


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


CREATE SCHEMA IF NOT EXISTS "auth";


ALTER SCHEMA "auth" OWNER TO "supabase_admin";


CREATE SCHEMA IF NOT EXISTS "public";


ALTER SCHEMA "public" OWNER TO "pg_database_owner";


COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE TYPE "auth"."aal_level" AS ENUM (
    'aal1',
    'aal2',
    'aal3'
);


ALTER TYPE "auth"."aal_level" OWNER TO "supabase_auth_admin";


CREATE TYPE "auth"."code_challenge_method" AS ENUM (
    's256',
    'plain'
);


ALTER TYPE "auth"."code_challenge_method" OWNER TO "supabase_auth_admin";


CREATE TYPE "auth"."factor_status" AS ENUM (
    'unverified',
    'verified'
);


ALTER TYPE "auth"."factor_status" OWNER TO "supabase_auth_admin";


CREATE TYPE "auth"."factor_type" AS ENUM (
    'totp',
    'webauthn',
    'phone',
    'recovery_code'
);


ALTER TYPE "auth"."factor_type" OWNER TO "supabase_auth_admin";


CREATE TYPE "auth"."oauth_authorization_status" AS ENUM (
    'pending',
    'approved',
    'denied',
    'expired'
);


ALTER TYPE "auth"."oauth_authorization_status" OWNER TO "supabase_auth_admin";


CREATE TYPE "auth"."oauth_client_type" AS ENUM (
    'public',
    'confidential'
);


ALTER TYPE "auth"."oauth_client_type" OWNER TO "supabase_auth_admin";


CREATE TYPE "auth"."oauth_registration_type" AS ENUM (
    'dynamic',
    'manual'
);


ALTER TYPE "auth"."oauth_registration_type" OWNER TO "supabase_auth_admin";


CREATE TYPE "auth"."oauth_response_type" AS ENUM (
    'code'
);


ALTER TYPE "auth"."oauth_response_type" OWNER TO "supabase_auth_admin";


CREATE TYPE "auth"."one_time_token_type" AS ENUM (
    'confirmation_token',
    'reauthentication_token',
    'recovery_token',
    'email_change_token_new',
    'email_change_token_current',
    'phone_change_token'
);


ALTER TYPE "auth"."one_time_token_type" OWNER TO "supabase_auth_admin";


CREATE OR REPLACE FUNCTION "auth"."email"() RETURNS "text"
    LANGUAGE "sql" STABLE
    AS $$
  select 
  coalesce(
    nullif(current_setting('request.jwt.claim.email', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'email')
  )::text
$$;


ALTER FUNCTION "auth"."email"() OWNER TO "supabase_auth_admin";


COMMENT ON FUNCTION "auth"."email"() IS 'Deprecated. Use auth.jwt() -> ''email'' instead.';



CREATE OR REPLACE FUNCTION "auth"."jwt"() RETURNS "jsonb"
    LANGUAGE "sql" STABLE
    AS $$
  select 
    coalesce(
        nullif(current_setting('request.jwt.claim', true), ''),
        nullif(current_setting('request.jwt.claims', true), '')
    )::jsonb
$$;


ALTER FUNCTION "auth"."jwt"() OWNER TO "supabase_auth_admin";


CREATE OR REPLACE FUNCTION "auth"."role"() RETURNS "text"
    LANGUAGE "sql" STABLE
    AS $$
  select 
  coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')
  )::text
$$;


ALTER FUNCTION "auth"."role"() OWNER TO "supabase_auth_admin";


COMMENT ON FUNCTION "auth"."role"() IS 'Deprecated. Use auth.jwt() -> ''role'' instead.';



CREATE OR REPLACE FUNCTION "auth"."uid"() RETURNS "uuid"
    LANGUAGE "sql" STABLE
    AS $$
  select 
  coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;


ALTER FUNCTION "auth"."uid"() OWNER TO "supabase_auth_admin";


COMMENT ON FUNCTION "auth"."uid"() IS 'Deprecated. Use auth.jwt() -> ''sub'' instead.';



CREATE OR REPLACE FUNCTION "public"."_achievements_after_assignments_review"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions', 'pg_temp'
    AS $$
DECLARE
  v_supabase_url text;
  v_service_key  text;
BEGIN
  IF NEW.status = 'reviewed' AND OLD.status IS DISTINCT FROM 'reviewed' THEN
    -- 5-star homework achievement
    IF NEW.rating = 5 THEN
      PERFORM public._grant_achievement(NEW.kid_id, 'homework_5_star');
    END IF;

    -- Best-effort push fan-out to notify-assignment-reviewed.
    BEGIN
      v_supabase_url := current_setting('app.settings.supabase_url', true);
      v_service_key  := current_setting('app.settings.service_role_key', true);
      IF v_supabase_url IS NOT NULL AND v_service_key IS NOT NULL
         AND v_supabase_url <> '' AND v_service_key <> '' THEN
        PERFORM extensions.http_post(
          url     := v_supabase_url || '/functions/v1/notify-assignment-reviewed',
          headers := jsonb_build_object(
                       'Content-Type',  'application/json',
                       'Authorization', 'Bearer ' || v_service_key
                     ),
          body    := jsonb_build_object('assignment_id', NEW.id)
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."_achievements_after_assignments_review"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."_achievements_after_coach_messages"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_kid_id uuid;
  v_purpose text;
BEGIN
  IF NEW.video_id IS NULL THEN RETURN NEW; END IF;

  SELECT purpose INTO v_purpose FROM public.videos WHERE id = NEW.video_id;
  IF v_purpose IS DISTINCT FROM 'parent_to_coach' THEN RETURN NEW; END IF;

  -- The recipient kid is the kid the parent recorded about.
  v_kid_id := NEW.recipient_kid_id;
  IF v_kid_id IS NULL THEN RETURN NEW; END IF;

  PERFORM public._grant_achievement(v_kid_id, 'first_video_to_coach');
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."_achievements_after_coach_messages"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."_achievements_after_orders"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF NEW.payment_method = 'points' AND NEW.kid_id IS NOT NULL THEN
    PERFORM public._grant_achievement(NEW.kid_id, 'first_reward_redeemed');
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."_achievements_after_orders"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."_achievements_after_personal_bests"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
  PERFORM public._grant_achievement(NEW.kid_id, 'first_pr');
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."_achievements_after_personal_bests"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."_achievements_after_points_ledger"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_count int;
BEGIN
  IF NEW.reason IN ('session_attended', 'weekly_visit_bonus') THEN
    PERFORM public._grant_achievement(NEW.kid_id, 'first_session_attended');
  ELSIF NEW.reason = 'pr_hit' THEN
    PERFORM public._grant_achievement(NEW.kid_id, 'first_pr');
  ELSIF NEW.reason = 'redemption' THEN
    PERFORM public._grant_achievement(NEW.kid_id, 'first_reward_redeemed');
  ELSIF NEW.reason = 'assignment_completed' THEN
    SELECT COUNT(*) INTO v_count
      FROM public.points_ledger
     WHERE kid_id = NEW.kid_id AND reason = 'assignment_completed';
    IF v_count >= 1 THEN
      PERFORM public._grant_achievement(NEW.kid_id, 'first_assignment_done');
    END IF;
    IF v_count >= 10 THEN
      PERFORM public._grant_achievement(NEW.kid_id, 'ten_assignments_done');
    END IF;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."_achievements_after_points_ledger"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."_achievements_after_swings"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_count int;
  v_streak int;
BEGIN
  SELECT COUNT(*) INTO v_count FROM public.swings WHERE kid_id = NEW.kid_id;

  IF v_count >= 1 THEN
    PERFORM public._grant_achievement(NEW.kid_id, 'first_swing');
  END IF;
  IF v_count >= 50 THEN
    PERFORM public._grant_achievement(NEW.kid_id, 'fifty_swings');
  END IF;
  IF v_count >= 100 THEN
    PERFORM public._grant_achievement(NEW.kid_id, 'hundred_swings');
  END IF;

  -- Distinct-day streak ending today. ROW_NUMBER() returns bigint, so cast
  -- to integer before subtracting from a date (date - integer = date).
  WITH days AS (
    SELECT DISTINCT (occurred_at AT TIME ZONE 'UTC')::date AS d
      FROM public.swings
     WHERE kid_id = NEW.kid_id
       AND occurred_at >= now() - INTERVAL '40 days'
  ),
  ordered AS (
    SELECT d, ROW_NUMBER() OVER (ORDER BY d DESC) AS rn FROM days
  )
  SELECT COUNT(*) INTO v_streak
    FROM ordered
   WHERE d = (CURRENT_DATE - (rn - 1)::integer);

  IF v_streak >= 7 THEN
    PERFORM public._grant_achievement(NEW.kid_id, 'streak_7');
  END IF;
  IF v_streak >= 30 THEN
    PERFORM public._grant_achievement(NEW.kid_id, 'streak_30');
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."_achievements_after_swings"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."_get_caller_tenant_family_ids"() RETURNS SETOF "uuid"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT id
    FROM public.families
   WHERE tenant_id = NULLIF(auth.jwt() ->> 'tenant_id', '')::uuid;
$$;


ALTER FUNCTION "public"."_get_caller_tenant_family_ids"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."_grant_achievement"("p_kid_id" "uuid", "p_key" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions', 'pg_temp'
    AS $$
DECLARE
  v_achievement public.achievements%ROWTYPE;
  v_tenant_id   uuid;
  v_balance     int;
  v_new_kid_ach uuid;
  v_supabase_url text;
  v_service_key  text;
BEGIN
  -- Look up the achievement; silently no-op for unknown keys so a typo in
  -- a trigger never breaks the inserting transaction.
  SELECT * INTO v_achievement FROM public.achievements WHERE key = p_key;
  IF NOT FOUND THEN RETURN; END IF;

  -- Resolve the kid's tenant. `kids` has no direct tenant_id column —
  -- tenant lives on families. If the kid was deleted between trigger
  -- fire and now, no-op.
  SELECT f.tenant_id
    INTO v_tenant_id
    FROM public.kids k
    JOIN public.families f ON f.id = k.family_id
   WHERE k.id = p_kid_id;
  IF v_tenant_id IS NULL THEN RETURN; END IF;

  -- Idempotent insert. RETURNING surfaces the new id only on a real
  -- insert (not on an ON CONFLICT skip).
  INSERT INTO public.kid_achievements (tenant_id, kid_id, achievement_id)
       VALUES (v_tenant_id, p_kid_id, v_achievement.id)
  ON CONFLICT (kid_id, achievement_id) DO NOTHING
  RETURNING id INTO v_new_kid_ach;

  IF v_new_kid_ach IS NULL THEN
    -- Already earned. Nothing else to do.
    RETURN;
  END IF;

  -- Points bonus, if any.
  IF v_achievement.points_bonus > 0 THEN
    UPDATE public.kids
       SET points_balance = points_balance + v_achievement.points_bonus
     WHERE id = p_kid_id
     RETURNING points_balance INTO v_balance;

    INSERT INTO public.points_ledger (
      tenant_id, kid_id, delta, reason, reference_type, reference_id, balance_after, note
    ) VALUES (
      v_tenant_id, p_kid_id, v_achievement.points_bonus, 'achievement_bonus',
      'achievement', v_new_kid_ach, v_balance, v_achievement.name
    )
    ON CONFLICT DO NOTHING;
  END IF;

  -- Best-effort push fan-out via pg_net + Edge Function.
  -- Wrapped in BEGIN/EXCEPTION so a missing extension or bad config
  -- never blocks the trigger.
  BEGIN
    v_supabase_url := current_setting('app.settings.supabase_url', true);
    v_service_key  := current_setting('app.settings.service_role_key', true);
    IF v_supabase_url IS NOT NULL AND v_service_key IS NOT NULL
       AND v_supabase_url <> '' AND v_service_key <> '' THEN
      PERFORM extensions.http_post(
        url     := v_supabase_url || '/functions/v1/notify-achievement',
        headers := jsonb_build_object(
                     'Content-Type',  'application/json',
                     'Authorization', 'Bearer ' || v_service_key
                   ),
        body    := jsonb_build_object(
                     'kid_id',         p_kid_id,
                     'achievement_id', v_achievement.id,
                     'achievement_key', v_achievement.key
                   )
      );
    END IF;
  EXCEPTION WHEN OTHERS THEN
    -- swallow; achievement is granted regardless
    NULL;
  END;
END;
$$;


ALTER FUNCTION "public"."_grant_achievement"("p_kid_id" "uuid", "p_key" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."_video_in_tenant"("p_video_id" "uuid", "p_tenant_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.videos v
    WHERE v.id = p_video_id
      AND v.tenant_id = p_tenant_id
  );
$$;


ALTER FUNCTION "public"."_video_in_tenant"("p_video_id" "uuid", "p_tenant_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."_video_in_tenant"("p_video_id" "uuid", "p_tenant_id" "uuid") IS 'RLS-bypass helper: returns true iff the given video row exists in the given tenant. Used by INSERT policies on coach_messages and assignments to break the videos<->coach_messages / videos<->assignments RLS cycle that otherwise causes 42P17 (see migration 20260507233000).';



CREATE OR REPLACE FUNCTION "public"."_video_is_parent_upload"("p_video_id" "uuid", "p_tenant_id" "uuid", "p_user_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.videos v
    WHERE v.id                  = p_video_id
      AND v.tenant_id           = p_tenant_id
      AND v.uploaded_by_user_id = p_user_id
      AND v.purpose             = 'parent_to_coach'
  );
$$;


ALTER FUNCTION "public"."_video_is_parent_upload"("p_video_id" "uuid", "p_tenant_id" "uuid", "p_user_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."_video_is_parent_upload"("p_video_id" "uuid", "p_tenant_id" "uuid", "p_user_id" "uuid") IS 'RLS-bypass helper: returns true iff the video was uploaded by the given user for parent_to_coach purpose in the given tenant. Used by coach_messages_insert_own_parent to avoid the videos<->coach_messages RLS cycle that causes 42P17 (same pattern as _video_in_tenant in 20260507233000).';



CREATE OR REPLACE FUNCTION "public"."activate_membership_with_scheduled_charge"("p_membership_id" "uuid", "p_tenant_id" "uuid", "p_family_id" "uuid", "p_amount_cents" integer, "p_charge_date" "date") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  -- 1. Activate the membership
  UPDATE public.memberships
  SET    status     = 'active',
         updated_at = now()
  WHERE  id        = p_membership_id
    AND  tenant_id = p_tenant_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Membership not found or tenant mismatch: %', p_membership_id;
  END IF;

  -- 2. Insert the scheduled balance charge
  INSERT INTO public.scheduled_charges
    (tenant_id, family_id, membership_id, amount_cents, charge_date, status)
  VALUES
    (p_tenant_id, p_family_id, p_membership_id, p_amount_cents, p_charge_date, 'pending');
END;
$$;


ALTER FUNCTION "public"."activate_membership_with_scheduled_charge"("p_membership_id" "uuid", "p_tenant_id" "uuid", "p_family_id" "uuid", "p_amount_cents" integer, "p_charge_date" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."after_family_waiver_signed"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_url text;
  v_key text;
BEGIN
  v_url := current_setting('app.settings.supabase_url', true);
  v_key := current_setting('app.settings.service_role_key', true);

  IF v_url IS NULL OR v_url = '' OR v_key IS NULL OR v_key = '' THEN
    RETURN NEW;
  END IF;

  PERFORM net.http_post(
    url     := v_url || '/functions/v1/notify-waiver-signed',
    headers := jsonb_build_object(
      'Content-Type',  'application/json',
      'Authorization', 'Bearer ' || v_key
    ),
    body    := jsonb_build_object('family_waiver_id', NEW.id::text)
  );

  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."after_family_waiver_signed"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."after_membership_cancel_requested"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_url     text;
  v_key     text;
BEGIN
  -- Only fire when cancel_requested_at transitions from NULL → non-null
  IF NEW.cancel_requested_at IS NULL THEN
    RETURN NEW;
  END IF;
  IF OLD.cancel_requested_at IS NOT NULL THEN
    RETURN NEW;
  END IF;

  -- GUC guard: only invoke if pg_net / URLs are configured
  v_url := current_setting('app.settings.supabase_url', true);
  v_key := current_setting('app.settings.service_role_key', true);

  IF v_url IS NULL OR v_url = '' OR v_key IS NULL OR v_key = '' THEN
    RETURN NEW;
  END IF;

  PERFORM net.http_post(
    url     := v_url || '/functions/v1/notify-cancel-requested',
    headers := jsonb_build_object(
      'Content-Type',  'application/json',
      'Authorization', 'Bearer ' || v_key
    ),
    body    := jsonb_build_object('membership_id', NEW.id::text)
  );

  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."after_membership_cancel_requested"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."archive_camp_draft"("p_event_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE v_event public.camp_events%ROWTYPE;
BEGIN
  SELECT * INTO v_event FROM public.camp_events WHERE id=p_event_id;
  IF NOT FOUND OR COALESCE(auth.jwt()->>'app_role','') NOT IN ('owner','admin','super_admin')
    OR NOT COALESCE(public.can_manage_booking_location(v_event.tenant_id,v_event.location_id),false) THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||v_event.tenant_id::text,0));
  SELECT * INTO v_event FROM public.camp_events WHERE id=p_event_id FOR UPDATE;
  IF v_event.status='archived' THEN RETURN; END IF;
  IF v_event.status<>'draft' OR v_event.sales_enabled OR EXISTS (SELECT 1 FROM public.camp_enrollments WHERE event_id=p_event_id)
    OR EXISTS (SELECT 1 FROM public.camp_purchase_confirmations WHERE event_id=p_event_id AND status='confirmed')
    THEN RAISE EXCEPTION 'camp_schedule_locked'; END IF;
  UPDATE public.camp_events SET status='archived',updated_by=auth.uid(),updated_at=now(),version=version+1 WHERE id=p_event_id;
END;
$$;


ALTER FUNCTION "public"."archive_camp_draft"("p_event_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."assign_booking_cage"("p_booking_id" "uuid", "p_cage_number" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE b public.bookings%ROWTYPE;
BEGIN
  SELECT * INTO b FROM public.bookings WHERE id=p_booking_id FOR UPDATE;
  IF NOT FOUND OR NOT COALESCE(public.can_manage_booking_location(b.tenant_id,b.location_id),false)
    OR COALESCE(auth.jwt()->>'app_role','') NOT IN ('owner','admin','super_admin')
  THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  UPDATE public.bookings SET cage_number=p_cage_number WHERE id=b.id;
END;
$$;


ALTER FUNCTION "public"."assign_booking_cage"("p_booking_id" "uuid", "p_cage_number" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."award_booking_completion_points"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_award       constant int := 10;
  v_new_balance int;
  v_already     boolean;
BEGIN
  -- Only fire on transitions INTO 'completed'.
  IF NEW.status IS DISTINCT FROM 'completed' THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'completed' THEN
    RETURN NEW;
  END IF;

  -- Idempotency: don't double-award if a prior attempt already inserted
  -- (e.g. an admin script flipped the row back and forth).
  SELECT EXISTS (
    SELECT 1 FROM public.points_ledger
     WHERE kid_id = NEW.kid_id
       AND reason = 'session_attended'
       AND reference_type = 'booking'
       AND reference_id = NEW.id
  ) INTO v_already;
  IF v_already THEN
    RETURN NEW;
  END IF;

  UPDATE public.kids
     SET points_balance = points_balance + v_award
   WHERE id = NEW.kid_id
   RETURNING points_balance INTO v_new_balance;

  INSERT INTO public.points_ledger (
    tenant_id, kid_id, delta, reason, reference_type, reference_id, balance_after, note
  ) VALUES (
    NEW.tenant_id, NEW.kid_id, v_award, 'session_attended', 'booking', NEW.id, v_new_balance, 'Session completed'
  );

  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."award_booking_completion_points"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."award_weekly_visit_points"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_week_count  int;
  v_award       int;
  v_new_balance int;
BEGIN
  -- Only fire on transitions INTO 'completed'.
  IF NEW.status IS DISTINCT FROM 'completed' THEN RETURN NEW; END IF;
  IF OLD.status = 'completed'                THEN RETURN NEW; END IF;

  -- Skip guest bookings — they don't count toward the member's weekly visit tally.
  IF NEW.is_guest THEN RETURN NEW; END IF;

  -- Count completed (non-guest) bookings for this kid in the current ISO week.
  -- date_trunc('week', ...) truncates to Monday 00:00 UTC (ISO week start).
  -- NEW.id is already 'completed' in the table (AFTER UPDATE), so it is
  -- included in this count, giving us this-visit's ordinal position.
  SELECT COUNT(*)::int
    INTO v_week_count
    FROM public.bookings
   WHERE kid_id      = NEW.kid_id
     AND tenant_id   = NEW.tenant_id
     AND status      = 'completed'
     AND is_guest    = false
     AND date_trunc('week', scheduled_start AT TIME ZONE 'UTC')
       = date_trunc('week', NEW.scheduled_start AT TIME ZONE 'UTC');

  -- Determine the incremental award for this visit.
  v_award := CASE
    WHEN v_week_count = 1 THEN 2
    WHEN v_week_count = 2 THEN 3
    ELSE 5
  END;

  -- Guard with the partial unique index; duplicate triggers are a graceful no-op.
  BEGIN
    UPDATE public.kids
       SET points_balance = points_balance + v_award
     WHERE id = NEW.kid_id
     RETURNING points_balance INTO v_new_balance;

    INSERT INTO public.points_ledger (
      tenant_id, kid_id, delta, reason, reference_type, reference_id, balance_after, note
    ) VALUES (
      NEW.tenant_id,
      NEW.kid_id,
      v_award,
      'weekly_visit_bonus',
      'booking',
      NEW.id,
      v_new_balance,
      'Visit ' || v_week_count || ' this week (+' || v_award || ' pts)'
    );
  EXCEPTION WHEN unique_violation THEN
    -- Already credited for this booking — undo the balance bump.
    UPDATE public.kids
       SET points_balance = points_balance - v_award
     WHERE id = NEW.kid_id;
  END;

  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."award_weekly_visit_points"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."book_session_with_friend"("p_tenant_id" "uuid", "p_location_id" "uuid", "p_kid_id" "uuid", "p_coach_id" "uuid", "p_session_type_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_scheduled_end" timestamp with time zone, "p_guest_name" "text", "p_guest_phone" "text" DEFAULT NULL::"text", "p_guest_email" "text" DEFAULT NULL::"text", "p_request_id" "uuid" DEFAULT NULL::"uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_payload jsonb := jsonb_build_array('friend',p_location_id,p_kid_id,p_coach_id,p_session_type_id,
    p_scheduled_start,p_scheduled_end,p_guest_name,p_guest_phone,p_guest_email);
  v_key uuid;
  v_receipt public.booking_friend_requests%ROWTYPE;
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR p_tenant_id IS DISTINCT FROM (auth.jwt()->>'tenant_id')::uuid THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.kids k JOIN public.families f ON f.id=k.family_id
    WHERE k.id=p_kid_id AND f.tenant_id=p_tenant_id AND f.parent_user_id=auth.uid()) THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||p_tenant_id::text,0));
  v_key := COALESCE(p_request_id,md5(v_payload::text)::uuid);
  SELECT * INTO v_receipt FROM public.booking_friend_requests WHERE tenant_id=p_tenant_id AND actor_id=auth.uid() AND request_id=v_key;
  IF FOUND THEN
    IF v_receipt.payload IS DISTINCT FROM v_payload THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
    RETURN v_receipt.result;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.session_types WHERE id=p_session_type_id AND tenant_id=p_tenant_id
    AND is_active AND type_category IN ('private','cage')) THEN
    RAISE EXCEPTION 'event_or_appointment_workflow_required';
  END IF;
  -- Only this already-authorized, transaction-scoped legacy pair operation may
  -- auto-fill its two INSERTs. Direct client INSERT is revoked, the internal
  -- function is private, and ordinary staff rentals still require a selection.
  PERFORM set_config('app.booking_friend_resources','on',true);
  v_result := public.book_session_with_friend_internal(p_tenant_id,p_location_id,p_kid_id,p_coach_id,p_session_type_id,
    p_scheduled_start,p_scheduled_end,p_guest_name,p_guest_phone,p_guest_email);
  PERFORM set_config('app.booking_friend_resources','off',true);
  INSERT INTO public.booking_friend_requests VALUES(p_tenant_id,auth.uid(),v_key,v_payload,v_result);
  RETURN v_result;
END;
$$;


ALTER FUNCTION "public"."book_session_with_friend"("p_tenant_id" "uuid", "p_location_id" "uuid", "p_kid_id" "uuid", "p_coach_id" "uuid", "p_session_type_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_scheduled_end" timestamp with time zone, "p_guest_name" "text", "p_guest_phone" "text", "p_guest_email" "text", "p_request_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."book_session_with_friend_internal"("p_tenant_id" "uuid", "p_location_id" "uuid", "p_kid_id" "uuid", "p_coach_id" "uuid", "p_session_type_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_scheduled_end" timestamp with time zone, "p_guest_name" "text", "p_guest_phone" "text" DEFAULT NULL::"text", "p_guest_email" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_role                  text;
  v_caller_tenant         uuid;
  v_membership_id         uuid;
  v_remaining             integer;
  v_new_remaining         integer;
  v_spw                   integer;
  v_weekly_used           integer;
  v_period_start          date;
  v_new_weekly_used       integer;
  v_weekly_remaining      integer;
  v_primary_id            uuid;
  v_guest_id              uuid;
  v_is_eft                boolean := false;
  v_balance_after         integer;
BEGIN
  v_role          := auth.jwt() ->> 'app_role';
  v_caller_tenant := (auth.jwt() ->> 'tenant_id')::uuid;

  IF v_role <> 'super_admin' AND v_caller_tenant IS DISTINCT FROM p_tenant_id THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
  END IF;

  IF v_role = 'parent' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM   public.kids k
      JOIN   public.families f ON f.id = k.family_id
      WHERE  k.id             = p_kid_id
        AND  f.parent_user_id = auth.uid()
        AND  f.tenant_id      = p_tenant_id
    ) THEN
      RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.locations
    WHERE  id = p_location_id AND tenant_id = p_tenant_id
  ) THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
  END IF;

  IF p_coach_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.coaches
    WHERE  id = p_coach_id AND tenant_id = p_tenant_id AND is_active = true
  ) THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.session_types
    WHERE  id = p_session_type_id AND tenant_id = p_tenant_id AND is_active = true
  ) THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
  END IF;

  -- ── OTC: deduct 2 credits ─────────────────────────────────────────────────
  SELECT id, sessions_remaining
  INTO   v_membership_id, v_remaining
  FROM   public.memberships
  WHERE  kid_id    = p_kid_id
    AND  tenant_id = p_tenant_id
    AND  plan_type = 'otc'
    AND  status    = 'active'
    AND  sessions_remaining IS NOT NULL
  ORDER BY started_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    IF v_remaining < 2 THEN
      RAISE EXCEPTION 'no_session_credits' USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.memberships
    SET    sessions_remaining = sessions_remaining - 2,
           updated_at         = now()
    WHERE  id = v_membership_id
    RETURNING sessions_remaining INTO v_new_remaining;
    v_weekly_remaining := -1;

  ELSE
    -- ── EFT: deduct 2 weekly credits ─────────────────────────────────────
    SELECT id, sessions_per_week, weekly_sessions_used, weekly_period_start
    INTO   v_membership_id, v_spw, v_weekly_used, v_period_start
    FROM   public.memberships
    WHERE  kid_id            = p_kid_id
      AND  tenant_id         = p_tenant_id
      AND  plan_type         = 'eft'
      AND  status            = 'active'
      AND  sessions_per_week IS NOT NULL
    ORDER BY started_at DESC
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
      IF v_period_start IS NULL
         OR v_period_start < date_trunc('week', current_date)::date
      THEN
        v_weekly_used  := 0;
        v_period_start := date_trunc('week', current_date)::date;
      END IF;

      IF v_weekly_used + 2 > v_spw THEN
        RAISE EXCEPTION 'no_session_credits' USING ERRCODE = 'P0001';
      END IF;

      v_new_weekly_used := v_weekly_used + 2;

      UPDATE public.memberships
      SET    weekly_sessions_used  = v_new_weekly_used,
             weekly_period_start   = v_period_start,
             updated_at            = now()
      WHERE  id = v_membership_id;

      v_new_remaining    := -1;
      v_weekly_remaining := GREATEST(0, v_spw - v_new_weekly_used);
      v_is_eft           := true;

    ELSE
      -- EFT unlimited or no tracked membership
      v_new_remaining    := -1;
      v_weekly_remaining := -1;
    END IF;
  END IF;

  -- ── Insert primary booking ────────────────────────────────────────────────
  INSERT INTO public.bookings (
    tenant_id, location_id, kid_id, coach_id, session_type_id,
    scheduled_start, scheduled_end, status, is_guest
  )
  VALUES (
    p_tenant_id, p_location_id, p_kid_id, p_coach_id, p_session_type_id,
    p_scheduled_start, p_scheduled_end, 'confirmed', false
  )
  RETURNING id INTO v_primary_id;

  -- ── Insert guest booking ──────────────────────────────────────────────────
  INSERT INTO public.bookings (
    tenant_id, location_id, kid_id, coach_id, session_type_id,
    scheduled_start, scheduled_end, status,
    is_guest, guest_name, guest_phone, guest_email
  )
  VALUES (
    p_tenant_id, p_location_id, p_kid_id, p_coach_id, p_session_type_id,
    p_scheduled_start, p_scheduled_end, 'confirmed',
    true, p_guest_name, p_guest_phone, p_guest_email
  )
  RETURNING id INTO v_guest_id;

  -- ── Award 100 Bring-a-Friend bonus points ─────────────────────────────────
  -- Increment kids.points_balance (the live balance the app reads) and capture
  -- the new value to write into the ledger row as balance_after (NOT NULL).
  UPDATE public.kids
  SET    points_balance = points_balance + 100
  WHERE  id = p_kid_id
  RETURNING points_balance INTO v_balance_after;

  INSERT INTO public.points_ledger (
    tenant_id, kid_id, delta, reason,
    reference_type, reference_id, balance_after
  )
  VALUES (
    p_tenant_id, p_kid_id, 100, 'bring_a_friend',
    'booking', v_primary_id, v_balance_after
  );

  RETURN jsonb_build_object(
    'primary_booking_id',        v_primary_id,
    'guest_booking_id',          v_guest_id,
    'sessions_remaining',        v_new_remaining,
    'weekly_sessions_remaining', v_weekly_remaining
  );
END;
$$;


ALTER FUNCTION "public"."book_session_with_friend_internal"("p_tenant_id" "uuid", "p_location_id" "uuid", "p_kid_id" "uuid", "p_coach_id" "uuid", "p_session_type_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_scheduled_end" timestamp with time zone, "p_guest_name" "text", "p_guest_phone" "text", "p_guest_email" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."booking_capacity_has_room"("p_tenant" "uuid", "p_location" "uuid", "p_rental" boolean, "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_exclude" "uuid" DEFAULT NULL::"uuid", "p_add" integer DEFAULT 1) RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  WITH base AS (
    SELECT CASE WHEN p_rental THEN rental_capacity ELSE lesson_capacity END AS capacity
    FROM public.scheduling_location_rules WHERE tenant_id=p_tenant AND location_id=p_location
      AND capacity_source='manual' AND approved_at IS NOT NULL
  ), reservations AS (
    SELECT b.scheduled_start AS starts,b.scheduled_end AS ends
    FROM public.bookings b JOIN public.session_types st ON st.id=b.session_type_id
    WHERE b.tenant_id=p_tenant AND b.location_id=p_location AND b.id IS DISTINCT FROM p_exclude
      AND (st.type_category='cage')=p_rental AND b.status NOT IN ('cancelled','no_show')
      AND b.scheduled_start<p_end AND b.scheduled_end>p_start
  ), windows AS (
    SELECT starts_at,ends_at,capacity FROM public.scheduling_capacity_overrides
    WHERE tenant_id=p_tenant AND location_id=p_location AND is_active
      AND category=CASE WHEN p_rental THEN 'rental' ELSE 'lesson' END
      AND starts_at<p_end AND ends_at>p_start
  ), boundaries AS (
    SELECT p_start AS moment
    UNION SELECT greatest(starts,p_start) FROM reservations
    UNION SELECT ends FROM reservations WHERE ends<p_end
    UNION SELECT greatest(starts_at,p_start) FROM windows
    UNION SELECT ends_at FROM windows WHERE ends_at<p_end
  )
  SELECT NOT EXISTS (
    SELECT 1 FROM boundaries t
    WHERE (SELECT count(*) FROM reservations r WHERE r.starts<=t.moment AND r.ends>t.moment)+p_add
      > COALESCE((SELECT min(w.capacity) FROM windows w WHERE w.starts_at<=t.moment AND w.ends_at>t.moment),
                 (SELECT capacity FROM base))
  ) AND EXISTS (SELECT 1 FROM base WHERE capacity IS NOT NULL);
$$;


ALTER FUNCTION "public"."booking_capacity_has_room"("p_tenant" "uuid", "p_location" "uuid", "p_rental" boolean, "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_exclude" "uuid", "p_add" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."calendar_events"("p_location" "uuid"[], "p_start" timestamp with time zone, "p_end" timestamp with time zone) RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $_$
DECLARE result jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'sign-in required'; END IF;
  IF COALESCE(auth.jwt()->>'app_role', '') NOT IN ('owner', 'admin', 'coach', 'super_admin')
     OR COALESCE(auth.jwt()->>'tenant_id', '') !~ '^[0-9a-f-]{36}$' THEN
    RAISE EXCEPTION 'Location not authorized';
  END IF;
  IF p_location IS NULL OR cardinality(p_location) = 0 THEN RETURN '[]'::jsonb; END IF;
  IF p_start IS NULL OR p_end IS NULL OR NOT isfinite(p_start) OR NOT isfinite(p_end)
     OR p_end <= p_start OR p_end > p_start + interval '43 days' THEN
    RAISE EXCEPTION 'Date window required';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(p_location) AS loc(id)
    WHERE loc.id IS NULL
       OR NOT EXISTS (
         SELECT 1 FROM locations l
         WHERE l.id = loc.id AND l.tenant_id = (auth.jwt()->>'tenant_id')::uuid
       )
       OR NOT (
         COALESCE(auth.jwt()->>'app_role', '') IN ('owner', 'super_admin')
         OR EXISTS (
           SELECT 1 FROM staff_locations s
           WHERE s.user_id = auth.uid() AND s.location_id = loc.id
         )
       )
  ) THEN RAISE EXCEPTION 'Location not authorized'; END IF;

  SELECT COALESCE(jsonb_agg(rows.event ORDER BY rows.event->>'starts_at'), '[]'::jsonb)
  INTO result
  FROM (
    SELECT jsonb_build_object(
      'id', b.id,
      'kind', CASE WHEN b.lead_appointment_id IS NOT NULL OR b.crm_prospect_id IS NOT NULL THEN 'lead' ELSE 'member' END,
      'location_id', b.location_id,
      'starts_at', b.scheduled_start,
      'ends_at', b.scheduled_end,
      'status', b.status,
      'staff_id', b.coach_id,
      'staff_name', COALESCE(NULLIF(btrim(co.first_name || ' ' || co.last_name), ''), 'Staff'),
      'room', b.cage_number,
      'calendar_name', CASE
        WHEN b.lead_appointment_id IS NOT NULL THEN COALESCE(
          NULLIF(btrim(a.calendar_snapshot->>'name'), ''),
          NULLIF(btrim(cal.data->>'name'), ''),
          'Lead visit')
        ELSE COALESCE(NULLIF(btrim(st.name), ''), 'Session')
      END,
      'thread_id', CASE
        WHEN b.lead_appointment_id IS NOT NULL OR b.crm_prospect_id IS NOT NULL
        THEN COALESCE(a.thread_id, b.crm_prospect_id) ELSE NULL END,
      'family_id', CASE
        WHEN b.lead_appointment_id IS NULL AND b.crm_prospect_id IS NULL THEN f.id ELSE NULL END,
      'contact_name', CASE
        WHEN b.lead_appointment_id IS NOT NULL OR b.crm_prospect_id IS NOT NULL THEN COALESCE(
          NULLIF(btrim(t.data->>'parent'), ''),
          NULLIF(btrim(t.phone), ''),
          NULLIF(btrim(t.data->>'email'), ''),
          'Lead')
        ELSE COALESCE(
          NULLIF(btrim(f.parent_first_name || ' ' || f.parent_last_name), ''),
          NULLIF(btrim(f.parent_phone), ''),
          NULLIF(btrim(f.parent_email), ''),
          'Member')
      END,
      'contact_phone', CASE
        WHEN b.lead_appointment_id IS NOT NULL OR b.crm_prospect_id IS NOT NULL THEN NULLIF(btrim(t.phone), '')
        ELSE NULLIF(btrim(f.parent_phone), '')
      END,
      'contact_email', CASE
        WHEN b.lead_appointment_id IS NOT NULL OR b.crm_prospect_id IS NOT NULL THEN NULLIF(btrim(t.data->>'email'), '')
        ELSE NULLIF(btrim(f.parent_email), '')
      END,
      'attending', CASE
        WHEN b.lead_appointment_id IS NOT NULL OR b.crm_prospect_id IS NOT NULL THEN
          CASE WHEN NULLIF(btrim(t.data->>'athlete'), '') IS NOT NULL
            AND lower(btrim(t.data->>'athlete')) IS DISTINCT FROM lower(COALESCE(NULLIF(btrim(t.data->>'parent'), ''), ''))
          THEN btrim(t.data->>'athlete') || CASE
            WHEN NULLIF(btrim(t.data->>'age'), '') IS NOT NULL THEN ', ' || btrim(t.data->>'age') ELSE '' END
          ELSE NULL END
        ELSE
          CASE WHEN k.id IS NOT NULL
            AND lower(btrim(k.first_name || ' ' || k.last_name)) IS DISTINCT FROM lower(btrim(COALESCE(f.parent_first_name, '') || ' ' || COALESCE(f.parent_last_name, '')))
          THEN btrim(k.first_name || ' ' || k.last_name) || CASE
            WHEN k.date_of_birth IS NOT NULL AND k.date_of_birth <= CURRENT_DATE
            THEN ', ' || EXTRACT(YEAR FROM age(CURRENT_DATE, k.date_of_birth))::int::text ELSE '' END
          ELSE NULL END
      END
    ) AS event
    FROM bookings b
    LEFT JOIN coaches co ON co.id = b.coach_id AND co.tenant_id = b.tenant_id
    LEFT JOIN kids k ON k.id = b.kid_id
    LEFT JOIN families f ON f.id = k.family_id AND f.tenant_id = b.tenant_id
    LEFT JOIN session_types st ON st.id = b.session_type_id AND st.tenant_id = b.tenant_id
    LEFT JOIN crm_lead_appointments a ON a.id = b.lead_appointment_id
    LEFT JOIN crm_lead_calendars cal ON cal.id = a.calendar_id AND cal.tenant_id = b.tenant_id
    LEFT JOIN crm_threads t ON t.id = COALESCE(a.thread_id, b.crm_prospect_id) AND t.tenant_id = b.tenant_id
    WHERE b.tenant_id = (auth.jwt()->>'tenant_id')::uuid
      AND b.location_id = ANY (p_location)
      AND b.scheduled_start < p_end
      AND b.scheduled_end > p_start
    ORDER BY b.scheduled_start
    LIMIT 2000
  ) rows;
  RETURN result;
END; $_$;


ALTER FUNCTION "public"."calendar_events"("p_location" "uuid"[], "p_start" timestamp with time zone, "p_end" timestamp with time zone) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."calendar_events"("p_location" "uuid"[], "p_start" timestamp with time zone, "p_end" timestamp with time zone) IS 'Read-only window of member and lead bookings. An owner or super_admin may read every location in their tenant. Other staff need a location grant. Does not record attendance.';



CREATE OR REPLACE FUNCTION "public"."can_access_coaching_booking"("p_booking" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.bookings b JOIN public.kids k ON k.id=b.kid_id
    JOIN public.families f ON f.id=k.family_id AND f.tenant_id=b.tenant_id
    WHERE b.id=p_booking AND public.can_manage_booking_location(b.tenant_id,b.location_id)
    AND (auth.jwt()->>'app_role'<>'coach' OR b.coach_id IS NULL OR EXISTS (
      SELECT 1 FROM public.coaches me WHERE me.user_id=auth.uid() AND me.tenant_id=b.tenant_id
      AND me.is_active AND (me.id=b.coach_id OR me.id=b.actual_coach_id OR me.capabilities->>'preset'='staff')))
  );
$$;


ALTER FUNCTION "public"."can_access_coaching_booking"("p_booking" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."can_correct_booking_instructor"("p_tenant_id" "uuid", "p_location_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT COALESCE(auth.jwt()->>'app_role' IN ('owner','admin','super_admin'),false)
    AND public.can_manage_booking_location(p_tenant_id,p_location_id);
$$;


ALTER FUNCTION "public"."can_correct_booking_instructor"("p_tenant_id" "uuid", "p_location_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."can_manage_booking_location"("p_tenant_id" "uuid", "p_location_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT auth.uid() IS NOT NULL
    AND p_tenant_id = (auth.jwt()->>'tenant_id')::uuid
    AND EXISTS (SELECT 1 FROM public.locations WHERE id=p_location_id AND tenant_id=p_tenant_id)
    AND (
      auth.jwt()->>'app_role' IN ('owner','super_admin')
      OR (auth.jwt()->>'app_role'='admin' AND EXISTS (
        SELECT 1 FROM public.staff_locations WHERE user_id=auth.uid() AND location_id=p_location_id))
      OR (auth.jwt()->>'app_role'='coach' AND EXISTS (
        SELECT 1 FROM public.coaches c JOIN public.coach_locations cl ON cl.coach_id=c.id
        WHERE c.user_id=auth.uid() AND c.tenant_id=p_tenant_id AND c.is_active AND cl.location_id=p_location_id))
    );
$$;


ALTER FUNCTION "public"."can_manage_booking_location"("p_tenant_id" "uuid", "p_location_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."can_override_booking_capacity"("p_tenant_id" "uuid", "p_location_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT COALESCE(auth.jwt()->>'app_role' IN ('owner','admin','super_admin'),false)
    AND public.can_manage_booking_location(p_tenant_id,p_location_id);
$$;


ALTER FUNCTION "public"."can_override_booking_capacity"("p_tenant_id" "uuid", "p_location_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cancel_assignment_for_coach"("p_assignment_id" "uuid") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_user_id        uuid := auth.uid();
  v_jwt_tenant_id  uuid;
  v_app_role       text;
  v_assignment     public.assignments%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'cancel_assignment_for_coach: not authenticated' USING ERRCODE = '28000';
  END IF;

  v_jwt_tenant_id := NULLIF(auth.jwt() ->> 'tenant_id', '')::uuid;
  v_app_role      := auth.jwt() ->> 'app_role';

  IF v_jwt_tenant_id IS NULL THEN
    RAISE EXCEPTION 'cancel_assignment_for_coach: missing tenant_id claim' USING ERRCODE = '28000';
  END IF;
  IF v_app_role IS DISTINCT FROM 'coach' THEN
    RAISE EXCEPTION 'cancel_assignment_for_coach: caller is not a coach' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_assignment
    FROM public.assignments
   WHERE id = p_assignment_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'cancel_assignment_for_coach: assignment % not found', p_assignment_id USING ERRCODE = 'P0002';
  END IF;

  IF v_assignment.tenant_id <> v_jwt_tenant_id THEN
    RAISE EXCEPTION 'cancel_assignment_for_coach: tenant mismatch' USING ERRCODE = '42501';
  END IF;

  IF v_assignment.coach_user_id <> v_user_id THEN
    RAISE EXCEPTION 'cancel_assignment_for_coach: only the assigning coach can cancel' USING ERRCODE = '42501';
  END IF;

  IF v_assignment.status <> 'pending' THEN
    RAISE EXCEPTION 'cancel_assignment_for_coach: assignment is %, cancellation is only allowed while pending', v_assignment.status USING ERRCODE = 'P0001';
  END IF;

  DELETE FROM public.assignments WHERE id = v_assignment.id;

  RETURN v_assignment.id;
END;
$$;


ALTER FUNCTION "public"."cancel_assignment_for_coach"("p_assignment_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cancel_booking"("p_booking_id" "uuid", "p_reason" "text" DEFAULT NULL::"text", "p_override" boolean DEFAULT false) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM set_config('app.booking_cancellation','on',true);
  v_result := public.cancel_booking_authorized_internal(p_booking_id,p_reason,p_override);
  PERFORM set_config('app.booking_cancellation','off',true);
  RETURN v_result;
END;
$$;


ALTER FUNCTION "public"."cancel_booking"("p_booking_id" "uuid", "p_reason" "text", "p_override" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cancel_booking_authorized_internal"("p_booking_id" "uuid", "p_reason" "text" DEFAULT NULL::"text", "p_override" boolean DEFAULT false) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  b public.bookings%ROWTYPE;
  v_role text := COALESCE(auth.jwt()->>'app_role','');
  v_coach public.coaches%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_role NOT IN ('owner','admin','super_admin','coach','parent') THEN
    RAISE EXCEPTION 'PERMISSION_DENIED';
  END IF;
  SELECT * INTO b FROM public.bookings WHERE id=p_booking_id
    AND tenant_id=(auth.jwt()->>'tenant_id')::uuid FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('code','NOT_FOUND','message','Booking not found or access denied'); END IF;
  IF v_role='parent' THEN
    IF p_override THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
    -- Family ownership is checked again by the existing policy function.
  ELSE
    IF NOT COALESCE(public.can_manage_booking_location(b.tenant_id,b.location_id),false) THEN
      RAISE EXCEPTION 'PERMISSION_DENIED';
    END IF;
    IF v_role='coach' THEN
      SELECT * INTO v_coach FROM public.coaches WHERE user_id=auth.uid() AND tenant_id=b.tenant_id AND is_active;
      IF v_coach.id IS NULL OR (v_coach.capabilities->>'preset' IS DISTINCT FROM 'staff'
        AND b.coach_id IS DISTINCT FROM v_coach.id AND b.actual_coach_id IS DISTINCT FROM v_coach.id) THEN
        RAISE EXCEPTION 'PERMISSION_DENIED';
      END IF;
    END IF;
  END IF;
  RETURN public.cancel_booking_policy_internal(p_booking_id,p_reason,p_override);
END;
$$;


ALTER FUNCTION "public"."cancel_booking_authorized_internal"("p_booking_id" "uuid", "p_reason" "text", "p_override" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cancel_booking_policy_internal"("p_booking_id" "uuid", "p_reason" "text" DEFAULT NULL::"text", "p_override" boolean DEFAULT false) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_booking       record;
  v_config        record;
  v_caller_tenant uuid;
  v_caller_role   text;
  v_mins_until    numeric;
  v_window_mins   numeric;
  v_kid_balance   int;
BEGIN
  -- Resolve caller context from JWT
  v_caller_tenant := (auth.jwt() ->> 'tenant_id')::uuid;
  v_caller_role   := coalesce(auth.jwt() ->> 'app_role', '');

  -- Load booking (tenant-scoped)
  SELECT b.*
    INTO v_booking
    FROM public.bookings b
   WHERE b.id = p_booking_id
     AND b.tenant_id = v_caller_tenant;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('code', 'NOT_FOUND',
      'message', 'Booking not found or access denied');
  END IF;

  -- Verify parent ownership (bypass for staff roles)
  IF v_caller_role NOT IN ('admin', 'owner', 'coach') THEN
    -- parent: must own the kid on the booking
    IF NOT EXISTS (
      SELECT 1 FROM public.kids k
       WHERE k.id = v_booking.kid_id
         AND k.family_id IN (
           SELECT f.id FROM public.families f
            WHERE f.parent_user_id = auth.uid()
         )
    ) THEN
      RETURN jsonb_build_object('code', 'NOT_FOUND',
        'message', 'Booking not found or access denied');
    END IF;
  END IF;

  -- Already cancelled?
  IF v_booking.status IN ('cancelled', 'no_show') THEN
    RETURN jsonb_build_object('code', 'ALREADY_CANCELLED',
      'message', 'Booking is already cancelled');
  END IF;

  -- Load tenant config (cancellation window + fee)
  SELECT tc.*
    INTO v_config
    FROM public.tenant_config tc
   WHERE tc.tenant_id = v_caller_tenant;

  -- Default values if config row missing
  IF NOT FOUND THEN
    v_config.booking_cancel_window_hours := 24;
    v_config.booking_cancel_fee_cents    := 0;
  END IF;

  -- Check cancellation window (only for non-override calls)
  IF NOT p_override THEN
    v_mins_until  := EXTRACT(EPOCH FROM (v_booking.scheduled_start - now())) / 60.0;
    v_window_mins := v_config.booking_cancel_window_hours * 60.0;

    IF v_mins_until > 0 AND v_mins_until < v_window_mins THEN
      -- Inside the cancellation window → return policy info, do NOT cancel
      RETURN jsonb_build_object(
        'code',         'LATE_CANCEL',
        'fee_cents',    v_config.booking_cancel_fee_cents,
        'window_hours', v_config.booking_cancel_window_hours,
        'message',      format(
          'This booking is within the %s-hour cancellation window.',
          v_config.booking_cancel_window_hours
        )
      );
    END IF;
  END IF;

  -- Perform cancellation
  UPDATE public.bookings
     SET status              = 'cancelled',
         cancelled_at        = now(),
         cancellation_reason = p_reason,
         updated_at          = now()
   WHERE id        = p_booking_id
     AND tenant_id = v_caller_tenant;

  -- Audit trail: write a points_ledger row (delta=0) for every cancellation.
  -- If a late-cancel fee is ever applied in points, change delta accordingly.
  IF v_booking.kid_id IS NOT NULL THEN
    SELECT coalesce(k.points_balance, 0)
      INTO v_kid_balance
      FROM public.kids k
     WHERE k.id = v_booking.kid_id;

    INSERT INTO public.points_ledger (
      tenant_id, kid_id, delta, balance_after, reason, reference_id
    ) VALUES (
      v_caller_tenant,
      v_booking.kid_id,
      0,
      coalesce(v_kid_balance, 0),
      'booking_cancelled',
      p_booking_id
    );
  END IF;

  RETURN jsonb_build_object('ok', true);
END;
$$;


ALTER FUNCTION "public"."cancel_booking_policy_internal"("p_booking_id" "uuid", "p_reason" "text", "p_override" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cancel_membership"("p_membership_id" "uuid", "p_override" boolean DEFAULT false) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_mem           record;
  v_config        record;
  v_caller_tenant uuid;
  v_caller_role   text;
  v_is_staff      boolean;
  v_notice_days   int;
  v_effective_at  timestamptz;
  v_period_end    timestamptz;
BEGIN
  v_caller_tenant := (auth.jwt() ->> 'tenant_id')::uuid;
  v_caller_role   := coalesce(auth.jwt() ->> 'app_role', '');
  v_is_staff      := v_caller_role IN ('admin', 'owner');

  -- Load membership (tenant-scoped)
  SELECT m.*
    INTO v_mem
    FROM public.memberships m
   WHERE m.id = p_membership_id
     AND m.tenant_id = v_caller_tenant;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('code', 'NOT_FOUND',
      'message', 'Membership not found or access denied');
  END IF;

  -- Ownership check: ALWAYS enforced for non-staff callers.
  -- p_override does NOT bypass ownership — it only bypasses the
  -- ALREADY_REQUESTED guard below (staff use case: re-process).
  IF NOT v_is_staff THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.families f
       WHERE f.id = v_mem.family_id
         AND f.parent_user_id = auth.uid()
    ) THEN
      RETURN jsonb_build_object('code', 'NOT_FOUND',
        'message', 'Membership not found or access denied');
    END IF;

    -- Non-staff callers must never use override — reject silently as NOT_FOUND
    -- to avoid leaking policy internals.
    IF p_override THEN
      RETURN jsonb_build_object('code', 'NOT_FOUND',
        'message', 'Membership not found or access denied');
    END IF;
  END IF;

  -- Only EFT memberships support notice-period self-serve cancellation
  IF v_mem.plan_type <> 'eft' THEN
    RETURN jsonb_build_object('code', 'NOT_EFT',
      'message', 'Only recurring (EFT) memberships can be cancelled through the app. '
               || 'Please contact staff to cancel a one-time plan.');
  END IF;

  -- Already fully cancelled?
  IF v_mem.status = 'cancelled' THEN
    RETURN jsonb_build_object('code', 'ALREADY_CANCELLED',
      'message', 'Membership is already cancelled');
  END IF;

  -- Already requested (and not a staff override)?
  IF v_mem.cancel_requested_at IS NOT NULL AND NOT p_override THEN
    RETURN jsonb_build_object('code', 'ALREADY_REQUESTED',
      'cancel_effective_at', to_char(v_mem.cancel_effective_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'message', 'Cancellation already requested');
  END IF;

  -- Load tenant config for notice period
  SELECT tc.membership_cancel_notice_days
    INTO v_notice_days
    FROM public.tenant_config tc
   WHERE tc.tenant_id = v_caller_tenant;

  IF NOT FOUND THEN
    v_notice_days := 30;
  END IF;

  -- Effective date = MAX(now + notice_days, next_billing_at)
  -- next_billing_at is the current period end for EFT subscriptions
  v_period_end := v_mem.next_billing_at;

  v_effective_at := GREATEST(
    now() + (v_notice_days || ' days')::interval,
    coalesce(v_period_end, now() + (v_notice_days || ' days')::interval)
  );

  -- Set cancel_requested_at + cancel_effective_at; do NOT change status yet
  -- (status remains 'active' until auto-cancel cron fires)
  UPDATE public.memberships
     SET cancel_requested_at = now(),
         cancel_effective_at = v_effective_at,
         updated_at          = now()
   WHERE id        = p_membership_id
     AND tenant_id = v_caller_tenant;

  RETURN jsonb_build_object(
    'ok',                 true,
    'cancel_effective_at', to_char(v_effective_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
  );
END;
$$;


ALTER FUNCTION "public"."cancel_membership"("p_membership_id" "uuid", "p_override" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."check_in_booking"("p_booking_id" "uuid") RETURNS json
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT public.record_booking_attendance(p_booking_id,'checkin');
$$;


ALTER FUNCTION "public"."check_in_booking"("p_booking_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."check_session_credits"("p_kid_id" "uuid", "p_tenant_id" "uuid") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_role              text;
  v_remaining         integer;
  v_spw               integer;  -- sessions_per_week
  v_weekly_used       integer;
  v_period_start      date;
BEGIN
  v_role := auth.jwt() ->> 'app_role';

  IF v_role <> 'super_admin'
     AND (auth.jwt() ->> 'tenant_id')::uuid IS DISTINCT FROM p_tenant_id
  THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
  END IF;

  IF v_role = 'parent' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM   public.kids k
      JOIN   public.families f ON f.id = k.family_id
      WHERE  k.id            = p_kid_id
        AND  f.parent_user_id = auth.uid()
        AND  f.tenant_id      = p_tenant_id
    ) THEN
      RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- ── OTC check ────────────────────────────────────────────────────────────
  SELECT sessions_remaining
  INTO   v_remaining
  FROM   public.memberships
  WHERE  kid_id    = p_kid_id
    AND  tenant_id = p_tenant_id
    AND  plan_type = 'otc'
    AND  status    = 'active'
    AND  sessions_remaining IS NOT NULL
  ORDER BY started_at DESC
  LIMIT 1;

  IF FOUND THEN
    RETURN v_remaining;
  END IF;

  -- ── EFT weekly check ─────────────────────────────────────────────────────
  SELECT sessions_per_week, weekly_sessions_used, weekly_period_start
  INTO   v_spw, v_weekly_used, v_period_start
  FROM   public.memberships
  WHERE  kid_id             = p_kid_id
    AND  tenant_id          = p_tenant_id
    AND  plan_type          = 'eft'
    AND  status             = 'active'
    AND  sessions_per_week  IS NOT NULL
  ORDER BY started_at DESC
  LIMIT 1;

  IF FOUND THEN
    -- If period is stale, treat used count as 0 for the check
    IF v_period_start IS NULL
       OR v_period_start < date_trunc('week', current_date)::date
    THEN
      v_weekly_used := 0;
    END IF;
    RETURN GREATEST(0, v_spw - v_weekly_used);
  END IF;

  -- No tracked OTC or limited EFT — unlimited
  RETURN -1;
END;
$$;


ALTER FUNCTION "public"."check_session_credits"("p_kid_id" "uuid", "p_tenant_id" "uuid") OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."marketing_report_snapshots" (
    "cache_key" "text" NOT NULL,
    "account_id" "text" NOT NULL,
    "kind" "text" NOT NULL,
    "parent_id" "text",
    "range_from" "date",
    "range_to" "date",
    "payload" "jsonb",
    "last_success_at" timestamp with time zone,
    "last_requested_at" timestamp with time zone,
    "last_viewed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "next_attempt_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "state" "text" DEFAULT 'queued'::"text" NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "lease_token" "uuid",
    "lease_until" timestamp with time zone,
    "last_error" "text",
    CONSTRAINT "marketing_report_snapshots_account_id_check" CHECK (("account_id" ~ '^act_[0-9]+$'::"text")),
    CONSTRAINT "marketing_report_snapshots_check" CHECK (((("range_from" IS NULL) AND ("range_to" IS NULL)) OR (("range_from" IS NOT NULL) AND ("range_to" IS NOT NULL) AND ("range_from" <= "range_to") AND (("range_to" - "range_from") <= 800)))),
    CONSTRAINT "marketing_report_snapshots_kind_check" CHECK (("kind" = ANY (ARRAY['profile'::"text", 'series'::"text", 'ads-daily'::"text", 'ads-range'::"text", 'children-ad'::"text", 'children-adset'::"text", 'audience'::"text", 'creatives'::"text"]))),
    CONSTRAINT "marketing_report_snapshots_state_check" CHECK (("state" = ANY (ARRAY['queued'::"text", 'running'::"text", 'idle'::"text", 'error'::"text"])))
);


ALTER TABLE "public"."marketing_report_snapshots" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."claim_marketing_report"() RETURNS SETOF "public"."marketing_report_snapshots"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare k text;
begin
  if not pg_try_advisory_xact_lock(73190241) then return; end if;
  if exists(select 1 from marketing_sync_control where pause_until>now()) then return; end if;
  if exists(select 1 from marketing_report_snapshots
    where state='running' and lease_until>now()) then return; end if;
  select cache_key into k from marketing_report_snapshots
    where ((state in ('queued','error') and next_attempt_at<=now())
      or (state='running' and lease_until<=now()))
    order by case kind when 'profile' then 0 when 'series' then 1 when 'ads-daily' then 2 else 3 end,
      next_attempt_at
    for update skip locked limit 1;
  if k is null then return; end if;
  return query update marketing_report_snapshots set state='running',
    lease_token=gen_random_uuid(),lease_until=now()+interval '15 minutes'
    where cache_key=k returning *;
end $$;


ALTER FUNCTION "public"."claim_marketing_report"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."claim_waitlist_spot"("p_waitlist_id" "uuid") RETURNS json
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_entry public.booking_waitlist%ROWTYPE;
  v_tenant uuid := (auth.jwt()->>'tenant_id')::uuid;
  v_created jsonb;
  v_booking uuid;
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||v_tenant::text,0));
  SELECT w.* INTO v_entry FROM public.booking_waitlist w
    JOIN public.families f ON f.id=w.family_id AND f.tenant_id=w.tenant_id
    JOIN public.kids k ON k.id=w.kid_id AND k.family_id=f.id
    WHERE w.id=p_waitlist_id AND w.tenant_id=v_tenant AND f.parent_user_id=auth.uid() FOR UPDATE OF w;
  IF NOT FOUND THEN RETURN json_build_object('code','NOT_FOUND'); END IF;
  IF v_entry.status='claimed' AND v_entry.claimed_booking_id IS NOT NULL THEN
    RETURN json_build_object('code','OK','booking_id',v_entry.claimed_booking_id);
  END IF;
  IF v_entry.status<>'notified' THEN RETURN json_build_object('code','NOT_FOUND'); END IF;
  IF v_entry.claim_deadline IS NOT NULL AND now()>v_entry.claim_deadline THEN
    UPDATE public.booking_waitlist SET status='expired',updated_at=now() WHERE id=p_waitlist_id;
    RETURN json_build_object('code','CLAIM_EXPIRED');
  END IF;
  -- A claim is a normal credit-backed reservation, not a free booking or a
  -- privileged INSERT. Resource/capacity failures leave the offer unclaimed.
  v_created := public.create_customer_booking(v_entry.kid_id,v_entry.location_id,v_entry.session_type_id,
    v_entry.scheduled_start,v_entry.id,v_entry.coach_id);
  v_booking := (v_created->'booking'->>'id')::uuid;
  UPDATE public.booking_waitlist SET status='claimed',claimed_booking_id=v_booking,updated_at=now() WHERE id=p_waitlist_id;
  RETURN json_build_object('code','OK','booking_id',v_booking);
END;
$$;


ALTER FUNCTION "public"."claim_waitlist_spot"("p_waitlist_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."coaching_history_immutable"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN RAISE EXCEPTION 'coaching_history_is_append_only'; END;
$$;


ALTER FUNCTION "public"."coaching_history_immutable"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."complete_assignment_for_kid"("p_assignment_id" "uuid") RETURNS TABLE("assignment_id" "uuid", "new_balance" integer, "points_credited" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_user_id        uuid := auth.uid();
  v_jwt_tenant_id  uuid := (auth.jwt() ->> 'tenant_id')::uuid;
  v_assignment     public.assignments%ROWTYPE;
  v_family         public.families%ROWTYPE;
  v_kid_family_id  uuid;
  v_new_balance    integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'complete_assignment_for_kid: not authenticated' USING ERRCODE = '28000';
  END IF;

  IF v_jwt_tenant_id IS NULL THEN
    RAISE EXCEPTION 'complete_assignment_for_kid: missing tenant_id claim' USING ERRCODE = '28000';
  END IF;

  SELECT *
    INTO v_assignment
    FROM public.assignments
   WHERE id = p_assignment_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'complete_assignment_for_kid: assignment % not found', p_assignment_id USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_family
    FROM public.families
   WHERE id = v_assignment.family_id;

  IF v_family.parent_user_id <> v_user_id THEN
    RAISE EXCEPTION 'complete_assignment_for_kid: assignment does not belong to caller' USING ERRCODE = '42501';
  END IF;

  IF v_assignment.tenant_id <> v_jwt_tenant_id OR v_family.tenant_id <> v_jwt_tenant_id THEN
    RAISE EXCEPTION 'complete_assignment_for_kid: tenant mismatch' USING ERRCODE = '42501';
  END IF;

  -- Defense-in-depth: re-derive the kid's family_id from public.kids
  -- and confirm it matches the assignment's denormalised family_id.
  -- Guards against malformed assignments rows that bypassed the insert
  -- policy (e.g. via an out-of-band script) before we credit a balance.
  SELECT family_id INTO v_kid_family_id
    FROM public.kids
   WHERE id = v_assignment.kid_id;

  IF v_kid_family_id IS NULL THEN
    RAISE EXCEPTION 'complete_assignment_for_kid: kid % not found', v_assignment.kid_id USING ERRCODE = 'P0002';
  END IF;

  IF v_kid_family_id <> v_assignment.family_id THEN
    RAISE EXCEPTION 'complete_assignment_for_kid: kid/family mismatch' USING ERRCODE = '42501';
  END IF;

  IF v_assignment.status <> 'pending' THEN
    RAISE EXCEPTION 'complete_assignment_for_kid: assignment already %', v_assignment.status USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.assignments
     SET status = 'submitted',
         submitted_at = now()
   WHERE id = v_assignment.id;

  IF v_assignment.point_reward > 0 THEN
    UPDATE public.kids
       SET points_balance = points_balance + v_assignment.point_reward
     WHERE id = v_assignment.kid_id
     RETURNING points_balance INTO v_new_balance;

    BEGIN
      INSERT INTO public.points_ledger (
        tenant_id, kid_id, delta, reason, reference_type, reference_id, balance_after, note
      ) VALUES (
        v_jwt_tenant_id, v_assignment.kid_id, v_assignment.point_reward,
        'assignment_completed', 'assignment', v_assignment.id, v_new_balance, v_assignment.title
      );
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'complete_assignment_for_kid: already credited' USING ERRCODE = 'P0001';
    END;
  ELSE
    SELECT points_balance INTO v_new_balance FROM public.kids WHERE id = v_assignment.kid_id;
  END IF;

  assignment_id := v_assignment.id;
  new_balance := v_new_balance;
  points_credited := v_assignment.point_reward;
  RETURN NEXT;
END;
$$;


ALTER FUNCTION "public"."complete_assignment_for_kid"("p_assignment_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."consume_promo_code"("p_code" "text", "p_plan_name" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_tenant_id uuid;
  v_role      text;
  v_row       public.promo_codes%ROWTYPE;
BEGIN
  -- Verify caller is admin or owner for this tenant
  v_tenant_id := (auth.jwt() ->> 'tenant_id')::uuid;
  v_role      := (auth.jwt() ->> 'app_role');
  IF v_tenant_id IS NULL OR v_role NOT IN ('admin', 'owner') THEN
    RETURN jsonb_build_object('ok', false, 'error_code', 'FORBIDDEN');
  END IF;

  -- Lock the row to serialize concurrent consumption
  SELECT *
    INTO v_row
    FROM public.promo_codes
   WHERE tenant_id = v_tenant_id
     AND lower(code) = lower(p_code)
     FOR UPDATE;

  IF NOT FOUND OR NOT v_row.is_active THEN
    RETURN jsonb_build_object('ok', false, 'error_code', 'INVALID');
  END IF;

  IF v_row.expires_at IS NOT NULL AND v_row.expires_at <= now() THEN
    RETURN jsonb_build_object('ok', false, 'error_code', 'EXPIRED');
  END IF;

  -- Hard cap check under the row lock — prevents over-redemption races
  IF v_row.max_redemptions IS NOT NULL AND v_row.redemptions_used >= v_row.max_redemptions THEN
    RETURN jsonb_build_object('ok', false, 'error_code', 'EXHAUSTED');
  END IF;

  -- Plan mismatch
  IF p_plan_name IS NOT NULL
     AND array_length(v_row.applicable_plan_names, 1) > 0
     AND NOT (p_plan_name = ANY(v_row.applicable_plan_names)) THEN
    RETURN jsonb_build_object('ok', false, 'error_code', 'PLAN_MISMATCH');
  END IF;

  -- All checks passed: atomically increment redemptions_used
  UPDATE public.promo_codes
     SET redemptions_used = redemptions_used + 1
   WHERE id = v_row.id;

  RETURN jsonb_build_object(
    'ok',                       true,
    'id',                       v_row.id,
    'code',                     v_row.code,
    'discount_type',            v_row.discount_type,
    'discount_value',           v_row.discount_value,
    'stripe_promotion_code_id', v_row.stripe_promotion_code_id
  );
END;
$$;


ALTER FUNCTION "public"."consume_promo_code"("p_code" "text", "p_plan_name" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."consume_promo_code"("p_code" "text", "p_plan_name" "text") IS 'Atomically validates and consumes a promo code (FOR UPDATE prevents concurrent over-redemption). Caller must be admin/owner. Cancel the Stripe subscription if EXHAUSTED is returned.';



CREATE OR REPLACE FUNCTION "public"."create_customer_booking"("p_kid_id" "uuid", "p_location_id" "uuid", "p_session_type_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_request_id" "uuid", "p_coach_id" "uuid" DEFAULT NULL::"uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_tenant uuid;
  v_type public.session_types%ROWTYPE;
  v_booking public.bookings%ROWTYPE;
  v_request public.booking_creation_requests%ROWTYPE;
  v_payload jsonb := jsonb_build_array('customer',p_kid_id,p_location_id,p_session_type_id,p_scheduled_start);
  v_coach uuid;
  v_cage text;
  v_remaining integer;
  v_end timestamptz;
  v_local timestamp;
BEGIN
  SELECT f.tenant_id INTO v_tenant FROM public.kids k JOIN public.families f ON f.id=k.family_id
    WHERE k.id=p_kid_id AND f.parent_user_id=auth.uid();
  IF v_tenant IS NULL OR auth.uid() IS NULL OR v_tenant IS DISTINCT FROM (auth.jwt()->>'tenant_id')::uuid THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'request_id_required'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||v_tenant::text,0));
  SELECT * INTO v_request FROM public.booking_creation_requests WHERE tenant_id=v_tenant AND actor_id=auth.uid() AND request_id=p_request_id;
  IF FOUND THEN
    IF v_request.payload IS DISTINCT FROM v_payload THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
    SELECT * INTO v_booking FROM public.bookings WHERE id=v_request.booking_id;
    RETURN jsonb_build_object('booking',to_jsonb(v_booking),'sessions_remaining',public.check_session_credits(p_kid_id,v_tenant));
  END IF;
  SELECT * INTO v_type FROM public.session_types WHERE id=p_session_type_id AND tenant_id=v_tenant AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'session_type_not_found'; END IF;
  IF v_type.type_category NOT IN ('private','cage') THEN RAISE EXCEPTION 'event_or_appointment_workflow_required'; END IF;
  IF p_scheduled_start IS NULL OR p_scheduled_start<=now() OR NOT isfinite(p_scheduled_start) THEN RAISE EXCEPTION 'invalid_booking_dates'; END IF;
  v_end := p_scheduled_start+make_interval(mins=>v_type.duration_minutes);
  SELECT p_scheduled_start AT TIME ZONE l.timezone INTO v_local FROM public.locations l WHERE l.id=p_location_id AND l.tenant_id=v_tenant;
  IF v_local IS NULL THEN RAISE EXCEPTION 'location_not_found'; END IF;
  IF v_type.type_category='cage' THEN
    SELECT r.cage_number INTO v_cage FROM public.scheduling_resources r WHERE r.tenant_id=v_tenant
      AND r.location_id=p_location_id AND r.is_active AND r.purpose IN ('rental','both')
      AND public.is_scheduling_resource_free(v_tenant,p_location_id,r.cage_number,p_scheduled_start,v_end,NULL,NULL)
      ORDER BY r.cage_number LIMIT 1;
    IF v_cage IS NULL THEN RAISE EXCEPTION 'rental_resource_not_available'; END IF;
  END IF;
  SELECT c.id INTO v_coach FROM public.coaches c JOIN public.coach_locations cl ON cl.coach_id=c.id
    WHERE c.tenant_id=v_tenant AND c.is_active AND cl.location_id=p_location_id
      AND EXISTS (SELECT 1 FROM public.coach_availability a WHERE a.coach_id=c.id AND a.tenant_id=v_tenant
        AND a.location_id=p_location_id
        AND a.day_of_week=extract(dow FROM v_local)::int AND a.start_time<=v_local::time
        AND a.end_time>=(v_local+make_interval(mins=>v_type.duration_minutes))::time
        AND (v_local+make_interval(mins=>v_type.duration_minutes))::date=v_local::date
        AND (a.effective_from IS NULL OR a.effective_from<=v_local::date) AND (a.effective_until IS NULL OR a.effective_until>=v_local::date))
      AND NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.coach_id=c.id AND b.tenant_id=v_tenant
        AND b.status NOT IN ('cancelled','no_show') AND b.scheduled_start<v_end AND b.scheduled_end>p_scheduled_start
        AND ROW(b.session_type_id,b.scheduled_start,b.scheduled_end) IS DISTINCT FROM ROW(p_session_type_id,p_scheduled_start,v_end))
      AND (SELECT count(*) FROM public.bookings b WHERE b.coach_id=c.id AND b.tenant_id=v_tenant
        AND b.status NOT IN ('cancelled','no_show') AND b.scheduled_start<v_end AND b.scheduled_end>p_scheduled_start)<v_type.capacity
    ORDER BY (c.id=p_coach_id) DESC NULLS LAST,c.id LIMIT 1;
  IF v_coach IS NULL THEN RAISE EXCEPTION 'slot_not_available'; END IF;
  INSERT INTO public.bookings(tenant_id,location_id,kid_id,coach_id,session_type_id,scheduled_start,scheduled_end,cage_number,status)
    VALUES(v_tenant,p_location_id,p_kid_id,v_coach,p_session_type_id,p_scheduled_start,v_end,v_cage,'confirmed') RETURNING * INTO v_booking;
  v_remaining := public.deduct_session_credit(v_booking.id);
  INSERT INTO public.booking_creation_requests VALUES(v_tenant,auth.uid(),p_request_id,v_payload,v_booking.id);
  RETURN jsonb_build_object('booking',to_jsonb(v_booking),'sessions_remaining',v_remaining);
END;
$$;


ALTER FUNCTION "public"."create_customer_booking"("p_kid_id" "uuid", "p_location_id" "uuid", "p_session_type_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_request_id" "uuid", "p_coach_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_public_booking"("p_tenant_slug" "text", "p_coach_id" "uuid", "p_location_id" "uuid", "p_session_type_id" "uuid", "p_kid_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_request_id" "uuid" DEFAULT NULL::"uuid") RETURNS TABLE("booking_id" "uuid")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE v_result jsonb; v_key uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.tenants WHERE slug=p_tenant_slug AND id=(auth.jwt()->>'tenant_id')::uuid) THEN
    RAISE EXCEPTION 'tenant_not_found';
  END IF;
  -- Compatibility receipt for older clients; new clients send a fresh request
  -- ID per intended purchase, reusing it only on retry.
  v_key := COALESCE(p_request_id,md5(jsonb_build_array(auth.uid(),p_kid_id,p_location_id,p_session_type_id,p_scheduled_start)::text)::uuid);
  v_result := public.create_customer_booking(p_kid_id,p_location_id,p_session_type_id,p_scheduled_start,v_key,p_coach_id);
  RETURN QUERY SELECT (v_result->'booking'->>'id')::uuid;
END;
$$;


ALTER FUNCTION "public"."create_public_booking"("p_tenant_slug" "text", "p_coach_id" "uuid", "p_location_id" "uuid", "p_session_type_id" "uuid", "p_kid_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_request_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_staff_booking"("p_kid_id" "uuid", "p_location_id" "uuid", "p_session_type_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_scheduled_end" timestamp with time zone, "p_coach_id" "uuid" DEFAULT NULL::"uuid", "p_cage_number" "text" DEFAULT NULL::"text", "p_notes" "text" DEFAULT NULL::"text", "p_request_id" "uuid" DEFAULT NULL::"uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_tenant uuid := (auth.jwt()->>'tenant_id')::uuid;
  v_booking public.bookings%ROWTYPE;
  v_request public.booking_creation_requests%ROWTYPE;
  v_payload jsonb := jsonb_build_array(p_kid_id,p_location_id,p_session_type_id,p_scheduled_start,p_scheduled_end,p_coach_id,p_cage_number,p_notes);
  v_type public.session_types%ROWTYPE;
BEGIN
  IF NOT COALESCE(public.can_manage_booking_location(v_tenant,p_location_id),false)
    OR COALESCE(auth.jwt()->>'app_role','') NOT IN ('owner','admin','super_admin')
  THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'request_id_required'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||v_tenant::text,0));
  SELECT * INTO v_request FROM public.booking_creation_requests
    WHERE tenant_id=v_tenant AND actor_id=auth.uid() AND request_id=p_request_id;
  IF FOUND THEN
    IF v_request.payload IS DISTINCT FROM v_payload THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
    SELECT * INTO v_booking FROM public.bookings WHERE id=v_request.booking_id;
    RETURN to_jsonb(v_booking);
  END IF;
  SELECT * INTO v_type FROM public.session_types WHERE id=p_session_type_id AND tenant_id=v_tenant AND is_active;
  IF NOT FOUND OR v_type.type_category NOT IN ('private','cage') THEN RAISE EXCEPTION 'event_or_appointment_workflow_required'; END IF;
  IF p_scheduled_start IS NULL OR NOT isfinite(p_scheduled_start) OR p_scheduled_start<now() OR
    p_scheduled_end IS DISTINCT FROM p_scheduled_start + make_interval(mins=>v_type.duration_minutes)
  THEN RAISE EXCEPTION 'invalid_booking_dates_or_duration'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.kids k JOIN public.families f ON f.id=k.family_id
    WHERE k.id=p_kid_id AND f.tenant_id=v_tenant AND f.primary_location_id=p_location_id)
  THEN RAISE EXCEPTION 'athlete_not_at_location'; END IF;
  -- Reuse the established entitlement check/deduction in the SAME transaction.
  -- Any capacity/resource failure rolls back the deduction.
  INSERT INTO public.bookings(tenant_id,location_id,kid_id,coach_id,session_type_id,scheduled_start,scheduled_end,cage_number,notes,status)
  VALUES(v_tenant,p_location_id,p_kid_id,p_coach_id,p_session_type_id,p_scheduled_start,p_scheduled_end,p_cage_number,p_notes,'confirmed')
  RETURNING * INTO v_booking;
  PERFORM public.deduct_session_credit(v_booking.id);
  INSERT INTO public.booking_creation_requests VALUES(v_tenant,auth.uid(),p_request_id,v_payload,v_booking.id);
  RETURN to_jsonb(v_booking);
END;
$$;


ALTER FUNCTION "public"."create_staff_booking"("p_kid_id" "uuid", "p_location_id" "uuid", "p_session_type_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_scheduled_end" timestamp with time zone, "p_coach_id" "uuid", "p_cage_number" "text", "p_notes" "text", "p_request_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_staff_booking_series"("p_kid_id" "uuid", "p_location_id" "uuid", "p_session_type_id" "uuid", "p_starts" timestamp with time zone[], "p_cage_number" "text" DEFAULT NULL::"text", "p_notes" "text" DEFAULT NULL::"text", "p_request_id" "uuid" DEFAULT NULL::"uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_tenant uuid := (auth.jwt()->>'tenant_id')::uuid;
  v_payload jsonb := jsonb_build_array('series',p_kid_id,p_location_id,p_session_type_id,p_starts,p_cage_number,p_notes);
  v_request public.booking_creation_requests%ROWTYPE;
  v_series_id uuid;
  v_type public.session_types%ROWTYPE;
  v_start timestamptz;
  v_previous timestamptz;
  v_number integer := 0;
  v_booking jsonb;
  v_bookings jsonb;
  v_first_booking uuid;
BEGIN
  IF NOT COALESCE(public.can_manage_booking_location(v_tenant,p_location_id),false)
    OR COALESCE(auth.jwt()->>'app_role','') NOT IN ('owner','admin','super_admin') THEN
    RAISE EXCEPTION 'PERMISSION_DENIED';
  END IF;
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'request_id_required'; END IF;
  -- 52 is a request-size safety bound, not a business entitlement.
  IF p_starts IS NULL OR cardinality(p_starts)<2 OR cardinality(p_starts)>52
    OR array_ndims(p_starts)<>1 THEN RAISE EXCEPTION 'choose_2_to_52_occurrences'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||v_tenant::text,0));
  SELECT * INTO v_request FROM public.booking_creation_requests
    WHERE tenant_id=v_tenant AND actor_id=auth.uid() AND request_id=p_request_id;
  IF FOUND THEN
    IF v_request.payload IS DISTINCT FROM v_payload THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
    SELECT id INTO v_series_id FROM public.booking_series
      WHERE tenant_id=v_tenant AND created_by=auth.uid() AND request_id=p_request_id;
    IF v_series_id IS NULL THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
  ELSE
    SELECT * INTO v_type FROM public.session_types
      WHERE id=p_session_type_id AND tenant_id=v_tenant AND is_active;
    IF NOT FOUND OR v_type.type_category NOT IN ('private','cage') THEN
      RAISE EXCEPTION 'event_or_appointment_workflow_required';
    END IF;
    INSERT INTO public.booking_series(tenant_id,location_id,kid_id,session_type_id,created_by,request_id)
      VALUES(v_tenant,p_location_id,p_kid_id,p_session_type_id,auth.uid(),p_request_id)
      RETURNING id INTO v_series_id;
    FOREACH v_start IN ARRAY p_starts LOOP
      IF v_start IS NULL OR NOT isfinite(v_start) OR v_start<=now()
        OR (v_previous IS NOT NULL AND (v_start<=v_previous OR v_start<v_previous+make_interval(mins=>v_type.duration_minutes))) THEN
        RAISE EXCEPTION 'occurrences_must_be_future_unique_and_in_order';
      END IF;
      v_number := v_number+1;
      v_booking := public.create_staff_booking(
        p_kid_id,p_location_id,p_session_type_id,v_start,
        v_start+make_interval(mins=>v_type.duration_minutes),
        NULL,p_cage_number,p_notes,gen_random_uuid());
      IF v_first_booking IS NULL THEN v_first_booking := (v_booking->>'id')::uuid; END IF;
      INSERT INTO public.booking_series_occurrences
        (booking_id,series_id,tenant_id,location_id,occurrence_number,original_start)
        VALUES((v_booking->>'id')::uuid,v_series_id,v_tenant,p_location_id,v_number,v_start);
      v_previous := v_start;
    END LOOP;
    -- Use the same actor/request namespace as one-off bookings and walk-ins.
    -- A retry cannot accidentally create another kind of booking.
    INSERT INTO public.booking_creation_requests(tenant_id,actor_id,request_id,payload,booking_id)
      VALUES(v_tenant,auth.uid(),p_request_id,v_payload,v_first_booking);
  END IF;
  SELECT jsonb_agg(to_jsonb(b) ORDER BY o.occurrence_number) INTO v_bookings
    FROM public.booking_series_occurrences o JOIN public.bookings b ON b.id=o.booking_id
    WHERE o.series_id=v_series_id AND o.tenant_id=v_tenant;
  RETURN jsonb_build_object('series_id',v_series_id,'bookings',v_bookings);
END;
$$;


ALTER FUNCTION "public"."create_staff_booking_series"("p_kid_id" "uuid", "p_location_id" "uuid", "p_session_type_id" "uuid", "p_starts" timestamp with time zone[], "p_cage_number" "text", "p_notes" "text", "p_request_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_staff_walkin"("p_kid_id" "uuid", "p_location_id" "uuid", "p_session_type_id" "uuid", "p_cage_number" "text" DEFAULT NULL::"text", "p_notes" "text" DEFAULT NULL::"text", "p_request_id" "uuid" DEFAULT NULL::"uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_tenant uuid := (auth.jwt()->>'tenant_id')::uuid;
  v_payload jsonb := jsonb_build_array('walk_in',p_kid_id,p_location_id,p_session_type_id,p_cage_number,p_notes);
  v_request public.booking_creation_requests%ROWTYPE;
  v_booking public.bookings%ROWTYPE;
  v_type public.session_types%ROWTYPE;
  v_start timestamptz;
  v_result jsonb;
BEGIN
  IF NOT COALESCE(public.can_manage_booking_location(v_tenant,p_location_id),false)
    OR COALESCE(auth.jwt()->>'app_role','') NOT IN ('owner','admin','super_admin') THEN
    RAISE EXCEPTION 'PERMISSION_DENIED';
  END IF;
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'request_id_required'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||v_tenant::text,0));
  SELECT * INTO v_request FROM public.booking_creation_requests
    WHERE tenant_id=v_tenant AND actor_id=auth.uid() AND request_id=p_request_id;
  IF FOUND THEN
    IF v_request.payload IS DISTINCT FROM v_payload THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
    SELECT * INTO v_booking FROM public.bookings WHERE id=v_request.booking_id;
    RETURN to_jsonb(v_booking);
  END IF;
  SELECT * INTO v_type FROM public.session_types
    WHERE id=p_session_type_id AND tenant_id=v_tenant AND is_active;
  IF NOT FOUND OR v_type.type_category NOT IN ('private','cage') THEN
    RAISE EXCEPTION 'event_or_appointment_workflow_required';
  END IF;
  -- Server time, calculated after obtaining the reservation lock. Replays
  -- above retain the original start/end even if the client retries later.
  v_start := clock_timestamp();
  v_result := public.create_staff_booking(
    p_kid_id,p_location_id,p_session_type_id,v_start,
    v_start+make_interval(mins=>v_type.duration_minutes),
    NULL,p_cage_number,p_notes,p_request_id);
  -- The shared creation function owns insertion and credit deduction.
  -- Normalize its receipt to this operation's caller-controlled inputs, not
  -- the server-generated timestamps. Both changes commit or roll back together.
  UPDATE public.booking_creation_requests SET payload=v_payload
    WHERE tenant_id=v_tenant AND actor_id=auth.uid() AND request_id=p_request_id;
  RETURN v_result;
END;
$$;


ALTER FUNCTION "public"."create_staff_walkin"("p_kid_id" "uuid", "p_location_id" "uuid", "p_session_type_id" "uuid", "p_cage_number" "text", "p_notes" "text", "p_request_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_authorized_locations"() RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'name',name)),'[]') FROM locations
 WHERE crm_can_access(tenant_id,id) OR crm_suite_corporate(id);
$$;


ALTER FUNCTION "public"."crm_authorized_locations"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_booking_observer"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE t crm_threads%ROWTYPE; d jsonb;
BEGIN
 IF NEW.status='cancelled' THEN
  FOR t IN SELECT * FROM crm_threads WHERE tenant_id=NEW.tenant_id AND location_id=NEW.location_id
   AND data->'booking'->>'id'=NEW.id::text FOR UPDATE LOOP
   UPDATE crm_threads SET data=t.data||jsonb_build_object('stage','In follow-up','selection',NULL,'offered','[]'::jsonb,
    'booking',(t.data->'booking')||jsonb_build_object('status','cancelled'),
    'nurture',(t.data->'nurture')||jsonb_build_object('status','stopped','reason','Evaluation cancelled; staff review required, sales nurture not restarted'),
    'revision',(t.data->>'revision')::int+1,
    'events',(t.data->'events')||crm_event('booking','scheduler','Evaluation cancelled; reminders cancelled and sales nurture remains stopped.','cancelled',false)) WHERE id=t.id;
  END LOOP;
  RETURN NEW;
 END IF;
 IF NEW.status NOT IN ('confirmed','completed') OR NOT EXISTS(SELECT 1 FROM crm_evaluation_services WHERE location_id=NEW.location_id AND tenant_id=NEW.tenant_id AND session_type_id=NEW.session_type_id) THEN RETURN NEW; END IF;
 FOR t IN SELECT * FROM crm_threads WHERE tenant_id=NEW.tenant_id AND location_id=NEW.location_id
 AND (id=NEW.crm_prospect_id OR (kid_id IS NOT NULL AND kid_id=NEW.kid_id)) FOR UPDATE LOOP
 d:=t.data||jsonb_build_object('stage','Evaluation booked','booking',jsonb_build_object('id',NEW.id,'starts_at',NEW.scheduled_start,'status',NEW.status),
 'nurture',(t.data->'nurture')||jsonb_build_object('status','stopped','reason','Verified canonical booking '||NEW.id),
 'revision',(t.data->>'revision')::int+1,
 'events',(t.data->'events')||crm_event('booking','scheduler','Evaluation committed; sales follow-up stopped. Reminder timing recalculated from '||NEW.scheduled_start,'confirmed',false));
 UPDATE crm_threads SET data=d WHERE id=t.id;
 UPDATE crm_outbox SET status='suppressed',reason='Verified canonical booking' WHERE thread_id=t.id AND status='queued' AND purpose='inquiry';
 END LOOP;
 RETURN NEW;
END; $$;


ALTER FUNCTION "public"."crm_booking_observer"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_calendar_booking_context"("p_slug" "text") RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT jsonb_build_object(
    'tenant_id', t.id,
    'tenant_slug', t.slug,
    'tenant_name', t.name,
    'active', (c.data->>'active')::boolean
  )
  FROM crm_lead_calendars c
  JOIN tenants t ON t.id = c.tenant_id
  WHERE c.slug = p_slug;
$$;


ALTER FUNCTION "public"."crm_calendar_booking_context"("p_slug" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_calendar_hosts"("p_calendar" "uuid", "p_start" timestamp with time zone, "p_exclude" "uuid" DEFAULT NULL::"uuid") RETURNS SETOF "uuid"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE c crm_lead_calendars%ROWTYPE; h text; wall timestamp; ending timestamp; finish timestamptz;
 localwall timestamp; localend timestamp;
 windows jsonb; specific jsonb; pre integer; post integer;
BEGIN
 SELECT * INTO c FROM crm_lead_calendars WHERE id=p_calendar AND (data->>'active')::boolean;
 IF NOT FOUND OR p_start IS NULL OR NOT isfinite(p_start) THEN RETURN; END IF;
 wall:=p_start AT TIME ZONE (c.data->>'timezone');
 finish:=p_start+make_interval(mins=>(c.data->>'duration')::int);
 ending:=finish AT TIME ZONE (c.data->>'timezone');
 SELECT p_start AT TIME ZONE timezone,finish AT TIME ZONE timezone INTO localwall,localend
 FROM locations WHERE id=c.location_id;
 pre:=(c.data->>'before')::int; post:=(c.data->>'after')::int;
 IF p_start<now()+make_interval(hours=>(c.data->>'notice')::int)
 OR wall::date>(now() AT TIME ZONE (c.data->>'timezone'))::date+(c.data->>'horizon')::int
 OR wall::date<>ending::date OR ending-wall<>make_interval(mins=>(c.data->>'duration')::int)
 OR extract(second FROM wall)<>0 THEN RETURN; END IF;
 SELECT value->'windows' INTO windows FROM jsonb_array_elements(c.data->'weekly') WHERE (value->>'day')::int=extract(dow FROM wall)::int;
 SELECT value->'windows' INTO specific FROM jsonb_array_elements(c.data->'exceptions')
 WHERE value->>'date'=wall::date::text AND NULLIF(value->>'host_id','') IS NULL;
 windows:=COALESCE(specific,windows,'[]');
 FOR h IN SELECT jsonb_array_elements_text(c.data->'hosts') ORDER BY 1 LOOP
   SELECT value->'windows' INTO specific FROM jsonb_array_elements(c.data->'exceptions')
   WHERE value->>'date'=wall::date::text AND value->>'host_id'=h;
   IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(specific,windows)) w
     WHERE wall::time>=(w->>'start')::time AND ending::time<=(w->>'end')::time
     AND mod((extract(epoch FROM (wall::time-(w->>'start')::time))/60)::int,(c.data->>'duration')::int)=0) THEN CONTINUE; END IF;
   IF NOT EXISTS(SELECT 1 FROM coaches co JOIN coach_locations cl ON cl.coach_id=co.id
     WHERE co.id=h::uuid AND co.tenant_id=c.tenant_id AND co.is_active AND cl.location_id=c.location_id) THEN CONTINUE; END IF;
   IF NOT EXISTS(SELECT 1 FROM coach_availability a WHERE a.coach_id=h::uuid AND a.tenant_id=c.tenant_id
     AND a.location_id=c.location_id AND a.day_of_week=extract(dow FROM localwall)::int
     AND a.start_time<=localwall::time AND a.end_time>=localend::time AND localwall::date=localend::date
     AND (a.effective_from IS NULL OR a.effective_from<=localwall::date) AND (a.effective_until IS NULL OR a.effective_until>=localwall::date)) THEN CONTINUE; END IF;
   IF NOT EXISTS(SELECT 1 FROM scheduling_resources WHERE tenant_id=c.tenant_id AND location_id=c.location_id
     AND cage_number=c.data->>'cage' AND is_active AND purpose IN ('instruction','both')) THEN CONTINUE; END IF;
   IF NOT EXISTS(SELECT 1 FROM session_types WHERE id=(c.data->>'service_id')::uuid AND tenant_id=c.tenant_id
     AND is_active AND duration_minutes=(c.data->>'duration')::int) THEN CONTINUE; END IF;
   IF NOT booking_capacity_has_room(c.tenant_id,c.location_id,false,p_start,finish,p_exclude,1) THEN CONTINUE; END IF;
   IF NOT is_scheduling_resource_free(c.tenant_id,c.location_id,c.data->>'cage',
     p_start-make_interval(mins=>pre),finish+make_interval(mins=>post),p_exclude,NULL) THEN CONTINUE; END IF;
   IF EXISTS(SELECT 1 FROM bookings b LEFT JOIN crm_lead_appointments a ON a.id=b.lead_appointment_id
     WHERE b.tenant_id=c.tenant_id AND b.id IS DISTINCT FROM p_exclude AND b.status NOT IN ('cancelled','no_show')
     AND (b.coach_id=h::uuid OR (b.location_id=c.location_id AND b.cage_number=c.data->>'cage'))
     AND b.scheduled_start-make_interval(mins=>COALESCE(a.before_minutes,0))<finish+make_interval(mins=>post)
     AND b.scheduled_end+make_interval(mins=>COALESCE(a.after_minutes,0))>p_start-make_interval(mins=>pre)) THEN CONTINUE; END IF;
   RETURN NEXT h::uuid;
 END LOOP;
END; $$;


ALTER FUNCTION "public"."crm_calendar_hosts"("p_calendar" "uuid", "p_start" timestamp with time zone, "p_exclude" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_calendar_outcome"("p_location" "uuid", "p_id" "uuid", "p_status" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE result jsonb; previous text:=current_setting('app.booking_cancellation',true);
BEGIN
 IF p_status='cancelled' THEN PERFORM set_config('app.booking_cancellation','on',true); END IF;
 result:=crm_calendar_outcome_reservation(p_location,p_id,p_status);
 PERFORM set_config('app.booking_cancellation',COALESCE(previous,'off'),true);
 RETURN result;
END; $$;


ALTER FUNCTION "public"."crm_calendar_outcome"("p_location" "uuid", "p_id" "uuid", "p_status" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_calendar_outcome_reservation"("p_location" "uuid", "p_id" "uuid", "p_status" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE l crm_locations%ROWTYPE; a crm_lead_appointments%ROWTYPE;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
 SELECT a0.* INTO a FROM crm_lead_appointments a0 JOIN crm_lead_calendars c ON c.id=a0.calendar_id WHERE a0.id=p_id AND c.location_id=p_location;
 IF NOT FOUND OR p_status NOT IN ('cancelled','completed','no_show') THEN RAISE EXCEPTION 'Valid location appointment and outcome required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM bookings WHERE id=a.booking_id AND (status=p_status OR
   (status='confirmed' AND (p_status='cancelled' OR scheduled_start<=now()))))
 THEN RAISE EXCEPTION 'Outcome not valid for current appointment state'; END IF;
 UPDATE bookings SET status=p_status WHERE id=a.booking_id;
 INSERT INTO crm_activity(tenant_id,location_id,thread_id,actor,kind,evidence)
 VALUES(l.tenant_id,p_location,a.thread_id,auth.uid(),'appointment_outcome',jsonb_build_object('appointment_id',a.id,'status',p_status));
 RETURN crm_calendar_snapshot(p_location);
END; $$;


ALTER FUNCTION "public"."crm_calendar_outcome_reservation"("p_location" "uuid", "p_id" "uuid", "p_status" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_calendar_public"("p_slug" "text", "p_date" "date") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE c crm_lead_calendars%ROWTYPE; slots jsonb;
BEGIN
 SELECT * INTO c FROM crm_lead_calendars WHERE slug=p_slug AND (data->>'active')::boolean;
 IF NOT FOUND THEN RAISE EXCEPTION 'Calendar unavailable'; END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('starts_at',s,'ends_at',s+make_interval(mins=>(c.data->>'duration')::int)) ORDER BY s),'[]')
 INTO slots FROM generate_series(p_date::timestamp AT TIME ZONE (c.data->>'timezone'),
   (p_date+1)::timestamp AT TIME ZONE (c.data->>'timezone')-interval '1 minute',interval '1 minute') s
 WHERE EXISTS(SELECT 1 FROM crm_calendar_hosts(c.id,s));
 RETURN jsonb_build_object('name',c.data->>'name','description',c.data->>'description',
   'kind',c.data->>'kind','duration',c.data->'duration','timezone',c.data->>'timezone','active',true,
   'location',(SELECT name FROM locations WHERE id=c.location_id),'slots',slots);
END; $$;


ALTER FUNCTION "public"."crm_calendar_public"("p_slug" "text", "p_date" "date") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."crm_calendar_public"("p_slug" "text", "p_date" "date") IS 'Public slot listing. EXECUTE is granted to service_role only so the portal server can call it. anon and authenticated remain revoked.';



CREATE OR REPLACE FUNCTION "public"."crm_calendar_reschedule"("p_location" "uuid", "p_id" "uuid", "p_start" timestamp with time zone, "p_key" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE c crm_lead_calendars%ROWTYPE; a crm_lead_appointments%ROWTYPE;
BEGIN
 SELECT * INTO c FROM crm_lead_calendars WHERE location_id=p_location AND id=(
   SELECT calendar_id FROM crm_lead_appointments WHERE id=p_id);
 IF NOT FOUND OR NOT COALESCE(crm_can_access(c.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 SELECT * INTO a FROM crm_lead_appointments WHERE id=p_id;
 PERFORM crm_lead_execute(c.slug,jsonb_build_object('kind','reschedule','key',p_key,'starts_at',p_start),a.token_hash);
 INSERT INTO crm_activity(tenant_id,location_id,thread_id,actor,kind,evidence)
 VALUES(c.tenant_id,p_location,a.thread_id,auth.uid(),'staff_reschedule',jsonb_build_object('appointment_id',a.id,'starts_at',p_start,'key',p_key));
 RETURN crm_calendar_snapshot(p_location);
END; $$;


ALTER FUNCTION "public"."crm_calendar_reschedule"("p_location" "uuid", "p_id" "uuid", "p_start" timestamp with time zone, "p_key" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_calendar_save"("p_location" "uuid", "p_data" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $_$
DECLARE l crm_locations%ROWTYPE; cid uuid; host text; d jsonb; w jsonb; x jsonb; slugtext text; previous jsonb;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) OR NOT crm_suite_manager(p_location)
 THEN RAISE EXCEPTION 'Manager permission required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
 cid:=COALESCE(NULLIF(p_data->>'id','')::uuid,gen_random_uuid());
 IF NULLIF(p_data->>'id','') IS NULL AND EXISTS(SELECT 1 FROM crm_lead_calendars
   WHERE location_id=p_location AND slug=p_data->>'slug' AND data-'revision'=p_data-'id'-'slug'-'revision')
 THEN RETURN crm_calendar_snapshot(p_location); END IF;
 IF NULLIF(p_data->>'id','') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM crm_lead_calendars WHERE id=cid AND location_id=p_location)
 THEN RAISE EXCEPTION 'Calendar not available in this location'; END IF;
 SELECT data INTO previous FROM crm_lead_calendars WHERE id=cid;
 IF previous IS NOT NULL AND EXISTS(SELECT 1 FROM crm_lead_calendars WHERE id=cid AND slug<>p_data->>'slug')
 THEN RAISE EXCEPTION 'Existing public links cannot change; deactivate and create another calendar.'; END IF;
 IF previous IS NOT NULL AND previous-'revision'=p_data-'id'-'slug'-'revision'
   AND EXISTS(SELECT 1 FROM crm_lead_calendars WHERE id=cid AND slug=p_data->>'slug')
 THEN RETURN crm_calendar_snapshot(p_location); END IF;
 IF previous IS NOT NULL AND COALESCE((previous->>'revision')::int,0)<>COALESCE((p_data->>'revision')::int,0)
 THEN RAISE EXCEPTION 'Calendar changed. Refresh before editing again.'; END IF;
 IF COALESCE(length(trim(p_data->>'name')),0) NOT BETWEEN 1 AND 120
 OR COALESCE(p_data->>'kind','') NOT IN ('Assessment','Reassessment','Custom')
 OR COALESCE(p_data->>'mode','') NOT IN ('Personal','Shared pool')
 OR jsonb_typeof(p_data->'active') IS DISTINCT FROM 'boolean'
 OR COALESCE(length(p_data->>'description'),0)>2000
 OR NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=p_data->>'timezone')
 THEN RAISE EXCEPTION 'Valid name, type, assignment, timezone and status required'; END IF;
 FOREACH host IN ARRAY ARRAY['duration','before','after','notice','horizon'] LOOP
   IF COALESCE(p_data->>host,'')!~'^[0-9]+$' THEN RAISE EXCEPTION 'Explicit nonnegative booking rules required'; END IF;
 END LOOP;
 IF (p_data->>'duration')::int<=0 OR (p_data->>'horizon')::int<=0 THEN RAISE EXCEPTION 'Duration and horizon must be positive'; END IF;
 IF NOT EXISTS(SELECT 1 FROM session_types s JOIN crm_evaluation_services e ON e.session_type_id=s.id AND e.tenant_id=s.tenant_id
   WHERE s.id=(p_data->>'service_id')::uuid AND e.location_id=p_location AND s.tenant_id=l.tenant_id AND s.is_active
   AND s.duration_minutes=(p_data->>'duration')::int AND s.type_category<>'cage')
 THEN RAISE EXCEPTION 'Configured evaluation service with matching duration required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM scheduling_resources WHERE tenant_id=l.tenant_id AND location_id=p_location
   AND cage_number=p_data->>'cage' AND is_active AND purpose IN ('instruction','both'))
 THEN RAISE EXCEPTION 'Configured instruction resource required'; END IF;
 IF jsonb_typeof(p_data->'hosts') IS DISTINCT FROM 'array' OR jsonb_array_length(p_data->'hosts')<1
 OR (p_data->>'mode'='Personal' AND jsonb_array_length(p_data->'hosts')<>1)
 THEN RAISE EXCEPTION 'Choose one personal host or a shared pool'; END IF;
 FOR host IN SELECT jsonb_array_elements_text(p_data->'hosts') LOOP
   IF NOT EXISTS(SELECT 1 FROM coaches c JOIN coach_locations cl ON cl.coach_id=c.id WHERE c.id=host::uuid
     AND c.tenant_id=l.tenant_id AND c.is_active AND cl.location_id=p_location)
   THEN RAISE EXCEPTION 'Host not available in this location'; END IF;
 END LOOP;
 IF (SELECT count(*)<>count(DISTINCT value) FROM jsonb_array_elements_text(p_data->'hosts'))
 THEN RAISE EXCEPTION 'Duplicate host'; END IF;
 IF jsonb_typeof(p_data->'weekly') IS DISTINCT FROM 'array' OR jsonb_array_length(p_data->'weekly')<>7
 OR (SELECT count(DISTINCT value->>'day') FROM jsonb_array_elements(p_data->'weekly'))<>7
 OR jsonb_typeof(p_data->'exceptions') IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'Seven distinct weekly days and dated exceptions required'; END IF;
 FOR d IN SELECT value FROM jsonb_array_elements(p_data->'weekly') LOOP
   IF COALESCE(d->>'day','')!~'^[0-6]$' THEN RAISE EXCEPTION 'Invalid weekday'; END IF;
 END LOOP;
 FOR d IN SELECT value FROM jsonb_array_elements(p_data->'exceptions') LOOP
   IF COALESCE(d->>'date','')!~'^\d{4}-\d{2}-\d{2}$' THEN RAISE EXCEPTION 'Invalid exception date'; END IF;
   PERFORM (d->>'date')::date;
   IF NULLIF(d->>'host_id','') IS NOT NULL AND NOT (p_data->'hosts' ? (d->>'host_id'))
   THEN RAISE EXCEPTION 'Exception host must belong to this calendar'; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_data->'exceptions') e GROUP BY e->>'date',COALESCE(e->>'host_id','') HAVING count(*)>1)
 THEN RAISE EXCEPTION 'Duplicate dated exception'; END IF;
 FOR d IN SELECT value FROM jsonb_array_elements((p_data->'weekly')||(p_data->'exceptions')) LOOP
   IF jsonb_typeof(d->'windows') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Availability windows required'; END IF;
   IF (SELECT count(*)<>count(DISTINCT value) FROM jsonb_array_elements(d->'windows'))
   THEN RAISE EXCEPTION 'Duplicate availability window'; END IF;
   FOR w IN SELECT value FROM jsonb_array_elements(d->'windows') LOOP
     IF COALESCE(w->>'start','')!~'^([01][0-9]|2[0-3]):[0-5][0-9]$'
     OR COALESCE(w->>'end','')!~'^([01][0-9]|2[0-3]):[0-5][0-9]$'
     OR w->>'start'>=w->>'end' THEN RAISE EXCEPTION 'Window end must follow start'; END IF;
     FOR x IN SELECT value FROM jsonb_array_elements(d->'windows') LOOP
       IF w<>x AND w->>'start'<x->>'end' AND w->>'end'>x->>'start' THEN RAISE EXCEPTION 'Overlapping availability windows'; END IF;
     END LOOP;
   END LOOP;
 END LOOP;
 slugtext:=p_data->>'slug';
 IF COALESCE(slugtext,'')!~'^[a-z0-9][a-z0-9-]{2,99}$' THEN RAISE EXCEPTION 'Use a unique 3–100 character lowercase link slug'; END IF;
 INSERT INTO crm_lead_calendars(id,tenant_id,location_id,slug,data) VALUES(cid,l.tenant_id,p_location,slugtext,
   (p_data-'id'-'slug')||jsonb_build_object('revision',COALESCE((previous->>'revision')::int,0)+1))
 ON CONFLICT(id) DO UPDATE SET slug=EXCLUDED.slug,data=EXCLUDED.data,updated_at=now();
 INSERT INTO crm_activity(tenant_id,location_id,actor,kind,evidence)
 VALUES(l.tenant_id,p_location,auth.uid(),'calendar_saved',jsonb_build_object('calendar_id',cid,'configuration',p_data));
 RETURN crm_calendar_snapshot(p_location);
END; $_$;


ALTER FUNCTION "public"."crm_calendar_save"("p_location" "uuid", "p_data" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_calendar_set_evaluation_service"("p_location" "uuid", "p_session_type" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  l crm_locations%ROWTYPE;
  s session_types%ROWTYPE;
BEGIN
  SELECT * INTO l FROM crm_locations WHERE location_id = p_location;
  IF NOT FOUND THEN RAISE EXCEPTION 'Location not authorized'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM locations WHERE id = p_location AND tenant_id = l.tenant_id
  ) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
  IF NOT COALESCE(crm_can_access(l.tenant_id, p_location), false)
     OR NOT crm_suite_manager(p_location) THEN
    RAISE EXCEPTION 'Manager permission required';
  END IF;
  SELECT * INTO s FROM session_types
    WHERE id = p_session_type AND tenant_id = l.tenant_id AND is_active
      AND type_category <> 'cage';
  IF NOT FOUND THEN RAISE EXCEPTION 'Active session type required'; END IF;
  INSERT INTO crm_evaluation_services(location_id, tenant_id, session_type_id)
  VALUES (p_location, l.tenant_id, p_session_type)
  ON CONFLICT (location_id, session_type_id) DO NOTHING;
  RETURN jsonb_build_object(
    'location_id', p_location,
    'session_type_id', s.id,
    'name', s.name,
    'duration', s.duration_minutes,
    'mapped', true
  );
END; $$;


ALTER FUNCTION "public"."crm_calendar_set_evaluation_service"("p_location" "uuid", "p_session_type" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."crm_calendar_set_evaluation_service"("p_location" "uuid", "p_session_type" "uuid") IS 'Manager-only idempotent map of one active session type onto a location for lead calendars. Does not grant anon or service_role.';



CREATE OR REPLACE FUNCTION "public"."crm_calendar_snapshot"("p_location" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE l crm_locations%ROWTYPE;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 RETURN jsonb_build_object('timezone',l.timezone,'manage',crm_suite_manager(p_location),
 'calendars',COALESCE((SELECT jsonb_agg(data||jsonb_build_object('id',id,'slug',slug) ORDER BY data->>'name')
   FROM crm_lead_calendars WHERE location_id=p_location),'[]'),
 'hosts',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',c.id,'name',c.first_name||' '||c.last_name))
   FROM coaches c WHERE c.tenant_id=l.tenant_id AND c.is_active AND EXISTS(
   SELECT 1 FROM coach_locations cl WHERE cl.coach_id=c.id AND cl.location_id=p_location)),'[]'),
 'services',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'duration',s.duration_minutes))
   FROM session_types s JOIN crm_evaluation_services e ON e.session_type_id=s.id AND e.tenant_id=s.tenant_id
   WHERE e.location_id=p_location AND s.is_active),'[]'),
 'resources',COALESCE((SELECT jsonb_agg(jsonb_build_object('cage',cage_number)) FROM scheduling_resources
   WHERE location_id=p_location AND tenant_id=l.tenant_id AND is_active AND purpose IN ('instruction','both')),'[]'),
 'appointments',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.id,'calendar_id',c.id,
   'calendar_name',a.calendar_snapshot->>'name','kind',a.calendar_snapshot->>'kind','thread_id',a.thread_id,
   'parent',t.data->>'parent','athlete',t.data->>'athlete','starts_at',b.scheduled_start,
   'ends_at',b.scheduled_end,'host',h.first_name||' '||h.last_name,'status',b.status) ORDER BY b.scheduled_start DESC)
   FROM crm_lead_appointments a JOIN crm_lead_calendars c ON c.id=a.calendar_id
   JOIN bookings b ON b.id=a.booking_id JOIN crm_threads t ON t.id=a.thread_id JOIN coaches h ON h.id=b.coach_id
   WHERE c.location_id=p_location),'[]'));
END; $$;


ALTER FUNCTION "public"."crm_calendar_snapshot"("p_location" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_can_access"("p_tenant" "uuid", "p_location" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT COALESCE(
    auth.uid() IS NOT NULL
    AND p_tenant = (auth.jwt()->>'tenant_id')::uuid
    AND EXISTS (SELECT 1 FROM locations WHERE id = p_location AND tenant_id = p_tenant)
    AND (
      auth.jwt()->>'app_role' IN ('owner', 'super_admin')
      OR (
        EXISTS (SELECT 1 FROM staff_locations WHERE user_id = auth.uid() AND location_id = p_location)
        AND NOT EXISTS (
          SELECT 1 FROM crm_operators
          WHERE user_id = auth.uid() AND location_id = p_location AND access_role = 'corporate'
        )
        AND (
          auth.jwt()->>'app_role' = 'admin'
          OR (
            auth.jwt()->>'app_role' = 'coach'
            AND EXISTS (
              SELECT 1 FROM crm_operators
              WHERE user_id = auth.uid()
                AND tenant_id = p_tenant
                AND location_id = p_location
                AND access_role IN ('front_desk', 'manager')
            )
          )
        )
      )
    ),
    false
  );
$$;


ALTER FUNCTION "public"."crm_can_access"("p_tenant" "uuid", "p_location" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_channel_connection_lease"("p_location" "uuid", "p_lease" "uuid", "p_release" boolean DEFAULT false) RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
 IF p_release THEN
  DELETE FROM crm_channel_connection_leases WHERE location_id=p_location AND lease_id=p_lease; RETURN true;
 END IF;
 INSERT INTO crm_channel_connection_leases VALUES(p_location,p_lease,now()+interval '120 seconds')
 ON CONFLICT(location_id) DO UPDATE SET lease_id=EXCLUDED.lease_id,expires_at=EXCLUDED.expires_at
 WHERE crm_channel_connection_leases.expires_at<now();
 RETURN FOUND;
END; $$;


ALTER FUNCTION "public"."crm_channel_connection_lease"("p_location" "uuid", "p_lease" "uuid", "p_release" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_channel_diagnostics_cleanup"() RETURNS "void"
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
 DELETE FROM crm_channel_diagnostics WHERE created_at < now()-interval '90 days';
 DELETE FROM crm_channel_diagnostics WHERE id IN (
  SELECT id FROM (SELECT id,row_number() OVER(PARTITION BY tenant_id,location_id ORDER BY created_at DESC,id DESC) n
   FROM crm_channel_diagnostics) ranked WHERE n>10000);
$$;


ALTER FUNCTION "public"."crm_channel_diagnostics_cleanup"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_channel_internal"("p_tenant" "uuid", "p_actor" "uuid", "p_role" "text", "p_location" "uuid", "p_operation" "text", "p_args" "jsonb" DEFAULT '{}'::"jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
 IF p_role NOT IN ('owner','admin','coach') OR NOT EXISTS(
  SELECT 1 FROM crm_locations WHERE location_id=p_location AND tenant_id=p_tenant
 ) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',p_actor,'tenant_id',p_tenant,'app_role',p_role,'role','authenticated')::text,true);
 IF NOT COALESCE(crm_can_access(p_tenant,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 IF p_operation='status' THEN RETURN crm_pilot_status(p_location);
 ELSIF p_operation='manage' THEN RETURN crm_pilot_manage(p_location,p_args->>'action',COALESCE(p_args->'payload','{}'));
 ELSIF p_operation='setup' THEN RETURN crm_connection_setup(p_location,p_args->'binding',p_args->'config');
 ELSE RAISE EXCEPTION 'Unsupported internal channel operation'; END IF;
END; $$;


ALTER FUNCTION "public"."crm_channel_internal"("p_tenant" "uuid", "p_actor" "uuid", "p_role" "text", "p_location" "uuid", "p_operation" "text", "p_args" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_channel_release_readiness"() RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
 SELECT jsonb_build_object(
 'twilio',to_regclass('public.crm_channel_connections') IS NOT NULL
   AND to_regclass('public.crm_channel_connection_leases') IS NOT NULL
   AND to_regclass('public.crm_channel_diagnostics') IS NOT NULL
   AND to_regprocedure('public.crm_channel_connection_lease(uuid,uuid,boolean)') IS NOT NULL
   AND to_regprocedure('public.crm_channel_internal(uuid,uuid,text,uuid,text,jsonb)') IS NOT NULL,
 'gmail',to_regclass('public.crm_channel_diagnostics') IS NOT NULL
   AND to_regclass('public.crm_google_mailboxes') IS NOT NULL
   AND to_regclass('public.crm_google_oauth_states') IS NOT NULL
   AND to_regprocedure('public.crm_normal_mailbox(uuid,uuid,text,uuid,text,jsonb)') IS NOT NULL);
$$;


ALTER FUNCTION "public"."crm_channel_release_readiness"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_connection_operators"("p_location" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE result jsonb;
BEGIN
 IF NOT crm_suite_manager(p_location) THEN RAISE EXCEPTION 'Connection manager permission required'; END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',u.id,
  'name',COALESCE(NULLIF(concat_ws(' ',c.first_name,c.last_name),''),NULLIF(u.raw_user_meta_data->>'full_name',''),'Authorized location staff'),
  'role',COALESCE(o.access_role,'tenant administrator')) ORDER BY u.id),'[]') INTO result
 FROM auth.users u JOIN staff_locations g ON g.user_id=u.id AND g.location_id=p_location
 LEFT JOIN crm_operators o ON o.user_id=u.id AND o.location_id=p_location
 LEFT JOIN coaches c ON c.user_id=u.id AND c.tenant_id=(auth.jwt()->>'tenant_id')::uuid
 WHERE crm_pilot_operator_allowed(u.id,(auth.jwt()->>'tenant_id')::uuid,p_location);
 RETURN result;
END; $$;


ALTER FUNCTION "public"."crm_connection_operators"("p_location" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_connection_setup"("p_location" "uuid", "p_binding" "jsonb", "p_config" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $_$
DECLARE l crm_locations%ROWTYPE; numbers text[]; operator uuid; handset text; policy jsonb;
BEGIN
 IF NOT crm_suite_manager(p_location) THEN RAISE EXCEPTION 'Connection manager permission required'; END IF;
 -- Match the booking/CRM command lock order before locking the location row.
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||p_location::text,0));
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location FOR UPDATE;
 operator:=(p_config->>'operator_id')::uuid; handset:=p_config->>'staff_handset'; policy:=p_config->'policy';
 SELECT array_agg(DISTINCT value) INTO numbers FROM jsonb_array_elements_text(p_config->'approved_numbers');
 IF NOT crm_pilot_operator_allowed(operator,l.tenant_id,p_location) THEN RAISE EXCEPTION 'Select an eligible location operator'; END IF;
 IF COALESCE(p_binding->>'account_sid','')!~'^AC[0-9a-fA-F]{32}$'
 OR COALESCE(p_binding->>'sender','')!~'^\+[1-9][0-9]{7,14}$'
 OR COALESCE(p_binding->>'webhook_url','')!~'^https://'
 OR NULLIF(p_config->>'approval','') IS NULL OR NULLIF(policy->>'approval','') IS NULL
 OR COALESCE((policy->>'start_hour')::int,-1) NOT BETWEEN 0 AND 23
 OR COALESCE((policy->>'end_hour')::int,-1) NOT BETWEEN 1 AND 24
 OR (policy->>'start_hour')::int >= (policy->>'end_hour')::int
 OR COALESCE((policy->>'daily_cap')::int,0) NOT BETWEEN 1 AND 100
 OR COALESCE(cardinality(numbers),0) NOT BETWEEN 3 AND 20
 OR NOT COALESCE((p_binding->>'sender')=ANY(numbers),false)
 OR NOT COALESCE(handset=ANY(numbers),false) OR handset=p_binding->>'sender'
 OR EXISTS(SELECT 1 FROM unnest(numbers) n WHERE n IS NULL OR n!~'^\+[1-9][0-9]{7,14}$')
 THEN RAISE EXCEPTION 'Approved sender, distinct staff handsets, policy and consent evidence required'; END IF;
 IF EXISTS(SELECT 1 FROM crm_pilot_attempts a JOIN crm_outbox o ON o.id=a.outbox_id
  WHERE a.location_id=p_location AND (a.phase='attempting' OR o.status='unknown'))
 THEN RAISE EXCEPTION 'Reconcile uncertain dispatch attempts before changing a connection'; END IF;
 UPDATE crm_locations SET sender=p_binding->>'sender',account_sid=p_binding->>'account_sid',
  credential_ref='CRM_TWILIO_VAULT',webhook_url=p_binding->>'webhook_url',
  dispatch_policy=policy,callback_owner=operator,connection='rehearsal' WHERE location_id=p_location;
 INSERT INTO crm_pilot_config(location_id,operator_id,staff_handset,approved_numbers,approval,updated_by)
 VALUES(p_location,operator,handset,numbers,left(p_config->>'approval',2000),auth.uid())
 ON CONFLICT(location_id) DO UPDATE SET operator_id=EXCLUDED.operator_id,staff_handset=EXCLUDED.staff_handset,
  approved_numbers=EXCLUDED.approved_numbers,approval=EXCLUDED.approval,active=false,paused=true,
  revision=crm_pilot_config.revision+1,updated_at=now(),updated_by=auth.uid();
 INSERT INTO crm_activity(tenant_id,location_id,actor,kind,evidence)
 VALUES(l.tenant_id,p_location,auth.uid(),'connection configured',jsonb_build_object('provider','twilio','paused',true));
 RETURN crm_pilot_status(p_location);
END; $_$;


ALTER FUNCTION "public"."crm_connection_setup"("p_location" "uuid", "p_binding" "jsonb", "p_config" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_connection_setup_version"() RETURNS integer
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO 'public', 'pg_temp'
    AS $$ SELECT 1; $$;


ALTER FUNCTION "public"."crm_connection_setup_version"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_contact_attempt_count"("p_location" "uuid", "p_thread" "uuid", "p_phone" "text", "p_email" "text" DEFAULT NULL::"text") RETURNS bigint
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
 SELECT
 (SELECT count(*) FROM crm_outbox o JOIN crm_threads t ON t.id=o.thread_id
   WHERE o.location_id=p_location AND o.attempted_at>now()-interval '24 hours' AND (t.id=p_thread OR t.phone=p_phone)) +
 (SELECT count(*) FROM crm_google_send_attempts a JOIN crm_suite_records e ON e.id=a.message_id
   JOIN crm_threads t ON t.id=(e.data->>'thread_id')::uuid AND t.location_id=a.location_id
   WHERE a.location_id=p_location AND a.created_at>now()-interval '24 hours'
     AND (t.id=p_thread OR t.phone=p_phone OR e.data->>'from'=p_email));
$$;


ALTER FUNCTION "public"."crm_contact_attempt_count"("p_location" "uuid", "p_thread" "uuid", "p_phone" "text", "p_email" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_contact_experience_version"() RETURNS integer
    LANGUAGE "sql" IMMUTABLE
    AS $$ SELECT 1; $$;


ALTER FUNCTION "public"."crm_contact_experience_version"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_contacts_execute"("p_location" "uuid", "p_command" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE s jsonb:=crm_contacts_snapshot(p_location); k text:=p_command->>'kind'; c jsonb; target jsonb; t crm_suite_records%ROWTYPE;
 existing crm_contact_lists%ROWTYPE; l crm_locations%ROWTYPE; prior crm_actions%ROWTYPE; entity uuid;
 v_scope text:=COALESCE(p_command->>'scope','private'); manager boolean:=COALESCE(crm_suite_manager(p_location),false);
 v_name text:=trim(p_command->>'name'); v_key text:=p_command->>'key'; f jsonb:=p_command->'filters';
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 PERFORM pg_advisory_xact_lock(hashtextextended('crm-contacts:'||p_location::text,0));
 IF k IN ('list_save','list_delete') THEN
  SELECT * INTO existing FROM crm_contact_lists WHERE id=(p_command->>'id')::uuid FOR UPDATE;
  IF existing.id IS NOT NULL AND (existing.location_id<>p_location OR NOT
   (existing.user_id=auth.uid() OR existing.scope='location' AND manager)) THEN RAISE EXCEPTION 'Saved list not authorized'; END IF;
  IF k='list_delete' THEN
   IF existing.id IS NOT NULL THEN
    IF existing.version IS DISTINCT FROM (p_command->>'version')::integer THEN RAISE EXCEPTION 'Saved list changed; refresh first'; END IF;
    DELETE FROM crm_contact_lists WHERE id=existing.id;
   END IF;
  ELSE
   IF v_scope NOT IN ('private','location') OR v_name IS NULL OR length(v_name) NOT BETWEEN 1 AND 80 THEN RAISE EXCEPTION 'A valid name and list visibility are required'; END IF;
   IF (v_scope='location' OR existing.scope='location') AND NOT manager THEN RAISE EXCEPTION 'Manager permission required for location-shared lists'; END IF;
   IF existing.id IS NOT NULL AND existing.user_id<>auth.uid() AND v_scope='private' THEN RAISE EXCEPTION 'Only the creator can make a shared list private'; END IF;
   PERFORM crm_contacts_validate_filters(f);
   IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(COALESCE(f->'advanced'->'tagIds','[]')) tag_id
    WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(s->'tags') catalogue_tag WHERE catalogue_tag->>'id'=tag_id)) THEN RAISE EXCEPTION 'A filter tag is no longer available in this location'; END IF;
   IF existing.id IS NOT NULL THEN
    IF existing.name=v_name AND existing.filters=f AND existing.scope=v_scope THEN RETURN crm_contacts_snapshot(p_location); END IF;
    IF existing.version IS DISTINCT FROM (p_command->>'version')::integer THEN RAISE EXCEPTION 'Saved list changed; refresh first'; END IF;
    UPDATE crm_contact_lists SET name=v_name,filters=f,scope=v_scope,version=version+1,updated_at=now() WHERE id=existing.id;
   ELSE
    INSERT INTO crm_contact_lists(id,tenant_id,location_id,user_id,name,filters,scope)
    VALUES((p_command->>'id')::uuid,l.tenant_id,p_location,auth.uid(),v_name,f,v_scope);
   END IF;
  END IF;
 ELSIF k IN ('tag_define','tag_update') THEN
  IF COALESCE(length(v_key),0) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Stable tag action key required'; END IF;
  SELECT * INTO prior FROM crm_actions WHERE location_id=p_location AND crm_actions.key='contacts:'||v_key;
  IF FOUND THEN
   IF prior.actor<>auth.uid() OR prior.payload IS DISTINCT FROM p_command THEN RAISE EXCEPTION 'Tag action key reused'; END IF;
   RETURN crm_contacts_snapshot(p_location);
  END IF;
  IF k='tag_define' THEN
   IF NOT manager THEN RAISE EXCEPTION 'Manager permission required to create tags'; END IF;
   IF v_name IS NULL OR length(v_name) NOT BETWEEN 1 AND 80 OR COALESCE(p_command->>'entity','') NOT IN ('adult','family','athlete') THEN RAISE EXCEPTION 'Tag name and scope required'; END IF;
   IF EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id=p_location AND kind='tag'
    AND external_key=lower(p_command->>'entity'||':'||v_name) AND data->>'archived'='true')
    THEN RAISE EXCEPTION 'This tag was archived; create a different tag or review it in Audiences'; END IF;
   PERFORM crm_suite_record(p_location,'tag',lower(p_command->>'entity'||':'||v_name),
    jsonb_build_object('name',v_name,'entity',p_command->>'entity','archived',false,'status','active'));
  ELSE
   IF jsonb_typeof(p_command->'targets') IS DISTINCT FROM 'array' OR jsonb_array_length(p_command->'targets') NOT BETWEEN 1 AND 100
    OR COALESCE(p_command->>'operation','') NOT IN ('add','remove') THEN RAISE EXCEPTION 'Choose 1 to 100 contacts and a tag action'; END IF;
   IF jsonb_array_length(p_command->'targets')>1 AND NOT manager THEN RAISE EXCEPTION 'Manager permission required for bulk tagging'; END IF;
   SELECT * INTO t FROM crm_suite_records WHERE location_id=p_location AND kind='tag' AND id=(p_command->>'tag_id')::uuid;
   IF t.id IS NULL OR COALESCE(t.data->>'archived','false')='true' OR t.data->>'entity' NOT IN ('adult','family','athlete') THEN RAISE EXCEPTION 'Tag is no longer available'; END IF;
   FOR target IN SELECT * FROM jsonb_array_elements(p_command->'targets') LOOP
    SELECT value INTO c FROM jsonb_array_elements(s->'contacts') WHERE value->>'id'=target->>'contact_id';
    IF c IS NULL THEN RAISE EXCEPTION 'Contact is not available in this location'; END IF;
    entity:=crm_contacts_tag_target(p_location,c,t.data->>'entity',(target->>'athlete_id')::uuid);
    IF entity IS NULL THEN RAISE EXCEPTION 'This tag scope does not match the selected contact or athlete'; END IF;
    PERFORM crm_suite_record(p_location,'tagging',t.id||':'||entity,jsonb_build_object(
     'tag_id',t.id,'entity_type',t.data->>'entity','entity_id',entity,'removed',p_command->>'operation'='remove',
     'reason','Manual Contacts label update; no workflow event emitted','actor',auth.uid(),'at',now()));
   END LOOP;
  END IF;
  INSERT INTO crm_actions(tenant_id,location_id,key,payload,actor) VALUES(l.tenant_id,p_location,'contacts:'||v_key,p_command,auth.uid());
 ELSIF k='filter_preview' THEN
  PERFORM crm_contacts_validate_filters(f);
 ELSE
  PERFORM crm_contacts_execute_base(p_location,p_command);
 END IF;
 RETURN crm_contacts_snapshot(p_location);
END; $$;


ALTER FUNCTION "public"."crm_contacts_execute"("p_location" "uuid", "p_command" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_contacts_execute_base"("p_location" "uuid", "p_command" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $_$
DECLARE l crm_locations%ROWTYPE; k text:=p_command->>'kind'; v_filters jsonb:=p_command->'filters';
 n text:=trim(p_command->>'name'); existing crm_contact_lists%ROWTYPE; profile crm_contact_profiles%ROWTYPE;
 cid text:=p_command->>'contact_id'; current_contacts jsonb; prior crm_actions%ROWTYPE; new_id uuid;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT FOUND OR NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('crm-contact-lists:'||p_location::text||auth.uid()::text,0));
 IF k IN ('list_save','list_delete') THEN
  SELECT * INTO existing FROM crm_contact_lists WHERE id=(p_command->>'id')::uuid FOR UPDATE;
  IF FOUND AND (existing.user_id<>auth.uid() OR existing.location_id<>p_location) THEN RAISE EXCEPTION 'Saved list not authorized'; END IF;
  IF k='list_delete' THEN
   IF existing.id IS NOT NULL THEN
    IF existing.version IS DISTINCT FROM (p_command->>'version')::int THEN RAISE EXCEPTION 'Saved list changed; refresh first'; END IF;
    DELETE FROM crm_contact_lists WHERE id=existing.id;
   END IF;
  ELSE
   IF n IS NULL OR length(n) NOT BETWEEN 1 AND 80 OR jsonb_typeof(v_filters) IS DISTINCT FROM 'object'
    OR EXISTS(SELECT 1 FROM jsonb_each(v_filters) e WHERE e.key NOT IN ('segment','owner','source','stage','plan','query','sort')
     OR jsonb_typeof(e.value)<>'string' OR length(e.value#>>'{}')>200)
    OR COALESCE(v_filters->>'segment','all') NOT IN ('all','lead','paying','autopay','package','former','review')
    OR COALESCE(v_filters->>'sort','recent') NOT IN ('recent','name','owner')
    THEN RAISE EXCEPTION 'Invalid list name or filters'; END IF;
   IF existing.id IS NOT NULL THEN
    IF existing.name=n AND existing.filters=v_filters THEN RETURN crm_contacts_snapshot(p_location); END IF;
    IF existing.version IS DISTINCT FROM (p_command->>'version')::int THEN RAISE EXCEPTION 'Saved list changed; refresh first'; END IF;
    UPDATE crm_contact_lists SET name=n,filters=v_filters,version=version+1,updated_at=now() WHERE id=existing.id;
   ELSE
    INSERT INTO crm_contact_lists(id,tenant_id,location_id,user_id,name,filters)
    VALUES((p_command->>'id')::uuid,l.tenant_id,p_location,auth.uid(),n,v_filters);
   END IF;
  END IF;
 ELSIF k='contact_create' THEN
  new_id:=(p_command->>'id')::uuid;
  IF new_id IS NULL OR NULLIF(trim(p_command->>'name'),'') IS NULL OR length(p_command->>'name')>120
   OR COALESCE(p_command->>'phone','')!~'^\+[1-9][0-9]{7,14}$'
   OR length(COALESCE(p_command->>'email',''))>254
   OR (COALESCE(p_command->>'email','')<>'' AND p_command->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
   OR length(COALESCE(p_command->>'source',''))>120
   THEN RAISE EXCEPTION 'Contact name, E.164 phone and valid email required'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('crm-contact-create:'||p_location::text||new_id::text,0));
  SELECT * INTO prior FROM crm_actions WHERE location_id=p_location AND key='contact-create:'||new_id::text;
  IF FOUND THEN
   IF prior.actor<>auth.uid() OR prior.payload IS DISTINCT FROM p_command THEN RAISE EXCEPTION 'Contact creation key reused with different details'; END IF;
   RETURN crm_contacts_snapshot(p_location);
  END IF;
  INSERT INTO crm_threads(id,tenant_id,location_id,phone,data) VALUES(new_id,l.tenant_id,p_location,p_command->>'phone',
   jsonb_build_object('parent',trim(p_command->>'name'),'athlete','','age',NULL,'stage','New inquiry','revision',0,
    'hold','Contact identity and permission need review','consent',false,'voice_consent',false,'verified',false,
    'contact_reviewed',false,'contact_kind','lead','owner',NULL,'sms_draft','','note_draft','',
    'selection',NULL,'booking',NULL,'callback',NULL,'offered','[]'::jsonb,
    'events',jsonb_build_array(crm_event('contact created','staff','Contact recorded; no guardian identity or messaging permission inferred.','internal only',l.connection='simulated')),
    'nurture',jsonb_build_object('status','paused','reason','Contact only; no workflow started')));
  INSERT INTO crm_contact_profiles(location_id,contact_id,data,updated_by)
   VALUES(p_location,'thread:'||new_id::text,jsonb_build_object('name',trim(p_command->>'name'),'email',COALESCE(p_command->>'email',''),
    'note','','owner','','source',COALESCE(p_command->>'source','Manual')),auth.uid());
  INSERT INTO crm_actions(tenant_id,location_id,key,thread_id,payload,actor)
   VALUES(l.tenant_id,p_location,'contact-create:'||new_id::text,new_id,p_command,auth.uid());
 ELSIF k='contact_save' THEN
  current_contacts:=crm_contacts_snapshot(p_location);
  IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(current_contacts->'contacts') c WHERE c->>'id'=cid) THEN RAISE EXCEPTION 'Contact not available in this location'; END IF;
  IF jsonb_typeof(p_command->'data') IS DISTINCT FROM 'object'
   OR NULLIF(trim(p_command->'data'->>'name'),'') IS NULL
   OR length(p_command->'data'->>'name')>120
   OR EXISTS(SELECT 1 FROM jsonb_each(p_command->'data') e WHERE e.key NOT IN ('name','email','note','source','owner')
     OR jsonb_typeof(e.value)<>'string' OR length(e.value#>>'{}')>2000)
   OR length(COALESCE(p_command->'data'->>'email',''))>254
   OR (COALESCE(p_command->'data'->>'email','')<>'' AND p_command->'data'->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
   OR length(COALESCE(p_command->'data'->>'owner',''))>120 OR length(COALESCE(p_command->'data'->>'source',''))>120
   THEN RAISE EXCEPTION 'Invalid contact details'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('crm-contact-profile:'||p_location::text||cid,0));
  SELECT * INTO profile FROM crm_contact_profiles WHERE location_id=p_location AND contact_id=cid FOR UPDATE;
  IF COALESCE(profile.version,0) IS DISTINCT FROM (p_command->>'version')::int THEN RAISE EXCEPTION 'Contact changed; refresh before saving'; END IF;
  INSERT INTO crm_contact_profiles(location_id,contact_id,data,updated_by) VALUES(p_location,cid,p_command->'data',auth.uid())
   ON CONFLICT(location_id,contact_id) DO UPDATE SET data=EXCLUDED.data,version=crm_contact_profiles.version+1,updated_by=auth.uid(),updated_at=now();
  -- Display profile only: routing, consent, identity links, memberships and stage remain unchanged.
 ELSE RAISE EXCEPTION 'Unsupported Contacts action';
 END IF;
 RETURN crm_contacts_snapshot(p_location);
END; $_$;


ALTER FUNCTION "public"."crm_contacts_execute_base"("p_location" "uuid", "p_command" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_contacts_smart_lists_version"() RETURNS integer
    LANGUAGE "sql" IMMUTABLE
    AS $$ SELECT 1 $$;


ALTER FUNCTION "public"."crm_contacts_smart_lists_version"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_contacts_snapshot"("p_location" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE s jsonb:=crm_contacts_snapshot_base(p_location); c jsonb; a jsonb; enriched jsonb:='[]'; athletes jsonb;
 tags jsonb; athlete_tags jsonb; catalog jsonb; family_target uuid; adult_target uuid; kid_target uuid;
 created timestamptz; changed timestamptz; activity timestamptz; manager boolean:=COALESCE(crm_suite_manager(p_location),false);
BEGIN
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'name',data->>'name','entity',data->>'entity') ORDER BY lower(data->>'name')),'[]')
 INTO catalog FROM crm_suite_records WHERE location_id=p_location AND kind='tag'
  AND data->>'entity' IN ('family','adult','athlete') AND COALESCE(data->>'archived','false')<>'true';
 FOR c IN SELECT * FROM jsonb_array_elements(s->'contacts') LOOP
  family_target:=crm_contacts_tag_target(p_location,c,'family');
  adult_target:=crm_contacts_tag_target(p_location,c,'adult');
  SELECT min(t.created_at),greatest(max(t.created_at),max(crm_contacts_timestamp(e->>'at'))),
   max(crm_contacts_timestamp(e->>'at'))
  INTO created,changed,activity
  FROM crm_threads t LEFT JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(t.data->'events')='array' THEN t.data->'events' ELSE '[]'::jsonb END) e ON true
  WHERE t.location_id=p_location AND EXISTS(SELECT 1 FROM jsonb_array_elements(c->'opportunities') o WHERE o->>'thread_id'=t.id::text);
  -- Native creation timestamps are optional in the isolated schema. Unknown stays unknown.
  IF created IS NULL AND family_target IS NOT NULL THEN SELECT crm_contacts_timestamp(to_jsonb(f)->>'created_at') INTO created FROM families f WHERE id=family_target; END IF;
  changed:=greatest(changed,crm_contacts_timestamp(c->>'updated_at'));
  SELECT greatest(changed,max(log.created_at)) INTO changed FROM crm_actions log
   WHERE log.location_id=p_location AND (log.payload->>'contact_id'=c->>'id' OR EXISTS(
    SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(log.payload->'targets')='array' THEN log.payload->'targets' ELSE '[]'::jsonb END) target WHERE target->>'contact_id'=c->>'id'));
  SELECT greatest(activity,max(COALESCE(crm_contacts_timestamp(mail.data->>'received_at'),mail.created_at)))
   INTO activity FROM crm_suite_records mail WHERE mail.location_id=p_location AND mail.kind='email'
    AND EXISTS(SELECT 1 FROM jsonb_array_elements(c->'opportunities') o WHERE o->>'thread_id'=mail.data->>'thread_id');
  changed:=greatest(changed,activity);
  SELECT COALESCE(jsonb_agg(tag ORDER BY tag->>'name'),'[]') INTO tags FROM jsonb_array_elements(catalog) tag
  WHERE EXISTS(SELECT 1 FROM crm_suite_records x WHERE x.location_id=p_location AND x.kind='tagging'
   AND x.data->>'tag_id'=tag->>'id' AND COALESCE(x.data->>'removed','false')<>'true'
   AND ((tag->>'entity'='family' AND x.data->>'entity_type'='family' AND x.data->>'entity_id'=family_target::text)
    OR (tag->>'entity'='adult' AND x.data->>'entity_type'='adult' AND x.data->>'entity_id'=adult_target::text)));
  athletes:='[]';
  FOR a IN SELECT * FROM jsonb_array_elements(c->'athletes') LOOP
   kid_target:=(a->>'id')::uuid;
   SELECT COALESCE(jsonb_agg(tag ORDER BY tag->>'name'),'[]') INTO athlete_tags FROM (
    SELECT tag FROM jsonb_array_elements(catalog) tag WHERE tag->>'entity'='athlete'
    AND EXISTS(SELECT 1 FROM crm_suite_records x WHERE x.location_id=p_location AND x.kind='tagging'
     AND x.data->>'tag_id'=tag->>'id' AND x.data->>'entity_type'='athlete' AND x.data->>'entity_id'=kid_target::text
     AND COALESCE(x.data->>'removed','false')<>'true')) tagged;
   -- Keep each athlete's original membership projection, never a sibling's data.
   athletes:=athletes||jsonb_build_array(a||jsonb_build_object('tags',athlete_tags));
  END LOOP;
  enriched:=enriched||jsonb_build_array(c||jsonb_build_object('tags',tags,'athletes',athletes,'created_at',created,
   'tag_scopes',jsonb_build_object('family',family_target IS NOT NULL,'adult',adult_target IS NOT NULL),
   'updated_at',changed,'last_activity_at',activity,
   'sms_permission',CASE WHEN NOT EXISTS(SELECT 1 FROM jsonb_array_elements(c->'opportunities')) THEN 'unknown'
    WHEN NOT EXISTS(SELECT 1 FROM crm_threads t WHERE t.location_id=p_location
      AND EXISTS(SELECT 1 FROM jsonb_array_elements(c->'opportunities') o WHERE o->>'thread_id'=t.id::text)
      AND COALESCE(t.data->>'consent','false')<>'true') THEN 'recorded' ELSE 'not_recorded' END));
 END LOOP;
 RETURN s||jsonb_build_object('contacts',enriched,'tags',catalog,
  'permissions',jsonb_build_object('manage_tags',manager,'bulk_tags',manager,'share_lists',manager),
  'lists',COALESCE((SELECT jsonb_agg((to_jsonb(l)-'tenant_id'-'location_id'-'user_id')||
    jsonb_build_object('can_edit',l.user_id=auth.uid() OR l.scope='location' AND manager) ORDER BY lower(l.name))
   FROM crm_contact_lists l WHERE l.location_id=p_location AND (l.user_id=auth.uid() OR l.scope='location')),'[]'));
END; $$;


ALTER FUNCTION "public"."crm_contacts_snapshot"("p_location" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_contacts_snapshot_base"("p_location" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE l crm_locations%ROWTYPE; result jsonb;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT FOUND OR NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 WITH families_here AS (
  SELECT f.* FROM families f WHERE f.tenant_id=l.tenant_id AND f.primary_location_id=p_location
 ), thread_rows AS (
  SELECT t.*, CASE WHEN f.id IS NOT NULL AND (t.kid_id IS NULL OR EXISTS(
    SELECT 1 FROM kids k WHERE k.id=t.kid_id AND k.family_id=f.id))
   THEN 'family:'||f.id::text ELSE 'thread:'||t.id::text END AS contact_id
  FROM crm_threads t LEFT JOIN families_here f ON f.id=t.family_id
  WHERE t.tenant_id=l.tenant_id AND t.location_id=p_location
 ), identities AS (
  SELECT 'family:'||f.id::text AS id, f.id AS family_id FROM families_here f
   WHERE EXISTS(SELECT 1 FROM kids k WHERE k.family_id=f.id) OR EXISTS(SELECT 1 FROM thread_rows t WHERE t.family_id=f.id)
  UNION SELECT contact_id,NULL::uuid FROM thread_rows WHERE contact_id LIKE 'thread:%'
 ), contact_rows AS (
  SELECT i.id,i.family_id,
   COALESCE(NULLIF(p.data->>'name',''),(SELECT t.data->>'parent' FROM thread_rows t WHERE t.contact_id=i.id ORDER BY t.created_at DESC NULLS LAST LIMIT 1),
    NULLIF(to_jsonb(u)#>>'{raw_user_meta_data,full_name}',''),NULLIF(to_jsonb(u)#>>'{raw_user_meta_data,name}',''),'Family contact') AS name,
   COALESCE((SELECT t.phone FROM thread_rows t WHERE t.contact_id=i.id ORDER BY t.created_at DESC NULLS LAST LIMIT 1),to_jsonb(u)->>'phone','') AS phone,
   COALESCE(p.data->>'email',to_jsonb(u)->>'email','') AS email, COALESCE(p.data->>'note','') AS note,
   COALESCE(p.data->>'owner','') AS owner,COALESCE(p.data->>'source','') AS source,
   COALESCE(p.version,0) AS version,
   COALESCE(p.updated_at,(SELECT max(t.created_at) FROM thread_rows t WHERE t.contact_id=i.id)) AS updated_at,
   COALESCE((SELECT jsonb_agg(jsonb_build_object('id',k.id,'name',concat_ws(' ',k.first_name,k.last_name),
    'memberships',COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id',m.id,'plan',m.plan_name,'type',m.plan_type,'status',m.status,'remaining',m.sessions_remaining,
      'expires_at',to_jsonb(m)->>'expires_at','expiry_known',to_jsonb(m)?'expires_at',
      'started_at',m.started_at,'subscription',NULLIF(to_jsonb(m)->>'stripe_subscription_id','') IS NOT NULL,
      'ending',COALESCE((to_jsonb(m)->>'cancel_at_period_end')::boolean,false)
     ) ORDER BY m.started_at DESC) FROM memberships m WHERE m.kid_id=k.id AND m.tenant_id=l.tenant_id),'[]')
   ) ORDER BY k.id) FROM kids k WHERE k.family_id=i.family_id),'[]') AS athletes,
   COALESCE((SELECT jsonb_agg(jsonb_build_object('thread_id',t.id,'kid_id',t.kid_id,'athlete',t.data->>'athlete',
    'stage',COALESCE((SELECT s.data->'labels'->>(t.data->>'stage') FROM crm_suite_records s WHERE s.location_id=p_location AND s.kind='stage' AND s.external_key='main'),t.data->>'stage'),
    'owner',t.data->>'owner','source',COALESCE(r.data->>'source','Unknown'),
    'program',COALESCE(r.data->>'program',''),'next_action',COALESCE(r.data->>'next_action',''),
    'updated_at',t.created_at) ORDER BY t.id)
    FROM thread_rows t LEFT JOIN crm_suite_records r ON r.location_id=p_location AND r.kind='opportunity' AND r.external_key=t.id::text
    WHERE t.contact_id=i.id),'[]') AS opportunities
  FROM identities i LEFT JOIN families_here f ON f.id=i.family_id
   LEFT JOIN auth.users u ON u.id=f.parent_user_id
   LEFT JOIN crm_contact_profiles p ON p.location_id=p_location AND p.contact_id=i.id
 )
 SELECT COALESCE(jsonb_agg(to_jsonb(c) ORDER BY c.name,c.id),'[]') INTO result FROM contact_rows c;
 RETURN jsonb_build_object('contacts',result,'lists',COALESCE((SELECT jsonb_agg(to_jsonb(s) - 'tenant_id' - 'user_id' - 'location_id' ORDER BY lower(name))
  FROM crm_contact_lists s WHERE s.location_id=p_location AND s.user_id=auth.uid()),'[]'),'generated_at',now());
END; $$;


ALTER FUNCTION "public"."crm_contacts_snapshot_base"("p_location" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_contacts_tag_target"("p_location" "uuid", "c" "jsonb", "p_scope" "text", "p_kid" "uuid" DEFAULT NULL::"uuid") RETURNS "uuid"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE result uuid;
BEGIN
 IF p_scope='family' THEN result:=(c->>'family_id')::uuid;
 ELSIF p_scope='athlete' THEN
  SELECT (a->>'id')::uuid INTO result FROM jsonb_array_elements(c->'athletes') a WHERE a->>'id'=p_kid::text;
 ELSIF p_scope='adult' THEN
  IF c->>'family_id' IS NOT NULL THEN
   SELECT parent_user_id INTO result FROM families WHERE id=(c->>'family_id')::uuid;
  END IF;
  IF result IS NULL THEN SELECT (o->>'thread_id')::uuid INTO result FROM jsonb_array_elements(c->'opportunities') o ORDER BY o->>'thread_id' LIMIT 1; END IF;
 END IF;
 RETURN result;
END; $$;


ALTER FUNCTION "public"."crm_contacts_tag_target"("p_location" "uuid", "c" "jsonb", "p_scope" "text", "p_kid" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_contacts_timestamp"("value" "text") RETURNS timestamp with time zone
    LANGUAGE "plpgsql" IMMUTABLE
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
 IF value IS NULL OR value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' THEN RETURN NULL; END IF;
 RETURN value::timestamptz;
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RETURN NULL;
END; $$;


ALTER FUNCTION "public"."crm_contacts_timestamp"("value" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_contacts_validate_filters"("f" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql" IMMUTABLE
    SET "search_path" TO 'public', 'pg_temp'
    AS $_$
DECLARE a jsonb:=f->'advanced'; g jsonb; r jsonb; field text; op text; value text; item jsonb;
BEGIN
 IF jsonb_typeof(f) IS DISTINCT FROM 'object' OR EXISTS(
  SELECT 1 FROM jsonb_each(f) e WHERE e.key NOT IN ('segment','owner','source','stage','plan','query','sort','advanced')
  OR (e.key<>'advanced' AND (jsonb_typeof(e.value)<>'string' OR length(e.value#>>'{}')>200)))
  OR COALESCE(f->>'segment','all') NOT IN ('all','lead','paying','autopay','package','former','review')
  OR COALESCE(f->>'sort','recent') NOT IN ('recent','name','owner') THEN RAISE EXCEPTION 'Invalid contact filters'; END IF;
 IF a IS NULL THEN RETURN; END IF;
 IF jsonb_typeof(a) IS DISTINCT FROM 'object' OR a->'version' IS DISTINCT FROM '1'::jsonb
  OR COALESCE(a->>'join','') NOT IN ('AND','OR') OR COALESCE(a->>'tagScope','') NOT IN ('contact','athlete')
  OR COALESCE(a->>'tagMode','') NOT IN ('any','all','none')
  OR jsonb_typeof(a->'groups') IS DISTINCT FROM 'array' OR jsonb_array_length(a->'groups')>4
  OR jsonb_typeof(a->'tagIds') IS DISTINCT FROM 'array' OR jsonb_array_length(a->'tagIds')>20
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(a) k WHERE k NOT IN ('version','join','groups','tagScope','tagMode','tagIds'))
  THEN RAISE EXCEPTION 'Invalid advanced contact filters'; END IF;
 FOR item IN SELECT * FROM jsonb_array_elements(a->'tagIds') LOOP
  IF jsonb_typeof(item)<>'string' OR item#>>'{}' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RAISE EXCEPTION 'Invalid tag filter'; END IF;
 END LOOP;
 FOR g IN SELECT * FROM jsonb_array_elements(a->'groups') LOOP
  IF jsonb_typeof(g) IS DISTINCT FROM 'object' OR jsonb_typeof(g->'id') IS DISTINCT FROM 'string' OR COALESCE(length(g->>'id'),0) NOT BETWEEN 1 AND 80
   OR COALESCE(g->>'join','') NOT IN ('AND','OR') OR jsonb_typeof(g->'rules') IS DISTINCT FROM 'array'
   OR jsonb_array_length(g->'rules') NOT BETWEEN 1 AND 8
   OR EXISTS(SELECT 1 FROM jsonb_object_keys(g) k WHERE k NOT IN ('id','join','rules'))
   THEN RAISE EXCEPTION 'A rule group requires 1 to 8 conditions'; END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(g->'rules') LOOP
   field:=r->>'field'; op:=r->>'op'; value:=r->>'value';
   IF jsonb_typeof(r) IS DISTINCT FROM 'object' OR jsonb_typeof(r->'id') IS DISTINCT FROM 'string' OR COALESCE(length(r->>'id'),0) NOT BETWEEN 1 AND 80
    OR COALESCE(field,'') NOT IN ('status','plan','remaining','expiry','stage','source','owner','name','permission','created','updated','activity')
    OR jsonb_typeof(r->'value') IS DISTINCT FROM 'string' OR length(trim(value)) NOT BETWEEN 1 AND 200
    OR EXISTS(SELECT 1 FROM jsonb_object_keys(r) k WHERE k NOT IN ('id','field','op','value'))
    THEN RAISE EXCEPTION 'Complete each advanced filter condition'; END IF;
   IF field IN ('expiry','created','updated','activity') THEN
    IF op IS NULL OR op NOT IN ('eq','before','after') OR value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     OR to_char(value::date,'YYYY-MM-DD')<>value THEN RAISE EXCEPTION 'A valid date and date comparison are required'; END IF;
   ELSIF field='remaining' THEN
    IF op IS NULL OR op NOT IN ('eq','ne','lte','gt') OR value !~ '^[0-9]{1,7}(\.[0-9]{1,2})?$'
     THEN RAISE EXCEPTION 'A nonnegative session count is required'; END IF;
   ELSIF op IS NULL OR op NOT IN ('eq','ne','contains') THEN RAISE EXCEPTION 'Invalid text comparison'; END IF;
  END LOOP;
 END LOOP;
END; $_$;


ALTER FUNCTION "public"."crm_contacts_validate_filters"("f" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_ensure_location_row"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
  INSERT INTO public.crm_locations (location_id, tenant_id, timezone)
  VALUES (
    NEW.id,
    NEW.tenant_id,
    COALESCE(NULLIF(btrim(NEW.timezone), ''), 'America/Chicago')
  )
  ON CONFLICT (location_id) DO NOTHING;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."crm_ensure_location_row"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_event"("p_kind" "text", "p_author" "text", "p_body" "text", "p_status" "text", "p_sim" boolean) RETURNS "jsonb"
    LANGUAGE "sql"
    AS $$
 SELECT jsonb_build_object('id',gen_random_uuid(),'kind',p_kind,'author',p_author,'body',p_body,'status',p_status,'at',now(),'simulated',p_sim);
$$;


ALTER FUNCTION "public"."crm_event"("p_kind" "text", "p_author" "text", "p_body" "text", "p_status" "text", "p_sim" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_execute"("p_location" "uuid", "p_command" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE l crm_locations%ROWTYPE; t crm_threads%ROWTYPE; p crm_pilot_config%ROWTYPE;
 o crm_outbox%ROWTYPE; a crm_actions%ROWTYPE; k text:=p_command->>'kind';
 action_key text:=p_command->>'key'; d jsonb; effective jsonb:=p_command; due timestamptz;
BEGIN
 IF k NOT IN ('contact_review','cancel_message','release_message','send_later') THEN
  RETURN crm_execute_before_experience(p_location,p_command);
 END IF;
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT FOUND OR NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 IF p_command->>'source'='agent' THEN RAISE EXCEPTION 'Explicit staff action required'; END IF;
 IF NULLIF(trim(action_key),'') IS NULL OR length(action_key)>200 THEN RAISE EXCEPTION 'Stable action key required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||p_location::text,0));
 IF k IN ('release_message','send_later') THEN effective:=p_command||'{"kind":"send"}'::jsonb; END IF;
 SELECT * INTO a FROM crm_actions WHERE location_id=p_location AND key=action_key;
 IF FOUND THEN
  IF a.payload IS DISTINCT FROM effective THEN RAISE EXCEPTION 'Action key reused with different arguments'; END IF;
  RETURN crm_snapshot(p_location);
 END IF;
 SELECT * INTO t FROM crm_threads WHERE id=(p_command->>'thread_id')::uuid AND location_id=p_location FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Conversation not found'; END IF;
 IF (p_command->>'revision')::int IS DISTINCT FROM (t.data->>'revision')::int THEN RAISE EXCEPTION 'Conversation changed. Reload and review your draft.'; END IF;
 SELECT * INTO p FROM crm_pilot_config WHERE location_id=p_location;
 d:=t.data;
 IF k='contact_review' THEN
  IF NULLIF(trim(p_command->>'contact_name'),'') IS NULL OR length(p_command->>'contact_name')>120
   OR NULLIF(trim(p_command->>'text'),'') IS NULL THEN RAISE EXCEPTION 'Contact name and review evidence required'; END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=p_command->>'recipient_timezone') THEN RAISE EXCEPTION 'Choose a valid recipient timezone'; END IF;
  IF COALESCE((p_command->>'staff_test')::boolean,false) AND
   (p.location_id IS NULL OR NOT crm_suite_manager(p_location) OR NOT t.phone=ANY(p.approved_numbers) OR t.phone=l.sender)
   THEN RAISE EXCEPTION 'Staff test requires manager approval and an existing approved staff phone'; END IF;
  d:=d||jsonb_build_object('parent',trim(p_command->>'contact_name'),'contact_reviewed',true,
    'contact_kind',CASE WHEN COALESCE((p_command->>'staff_test')::boolean,false) THEN 'staff_test' ELSE 'lead' END,
    'recipient_timezone',p_command->>'recipient_timezone','revision',(d->>'revision')::int+1,
    'events',(d->'events')||crm_event('contact review','staff',left(p_command->>'text',1000),
      'Contact reviewed; guardian verification and channel consent unchanged',l.connection='simulated'));
  UPDATE crm_threads SET data=d WHERE id=t.id;
 ELSIF k='send_later' THEN
  IF p.location_id IS NULL THEN RAISE EXCEPTION 'Scheduled sending requires the configured dispatch worker'; END IF;
  due:=(p_command->>'scheduled_at')::timestamptz;
  IF due IS NULL OR due<=now() OR due>now()+interval '90 days' THEN RAISE EXCEPTION 'Choose a future time within 90 days'; END IF;
  PERFORM crm_execute_before_experience(p_location,p_command||'{"kind":"send"}'::jsonb);
  UPDATE crm_actions SET payload=effective WHERE location_id=p_location AND key=action_key;
  UPDATE crm_outbox SET scheduled_at=due WHERE location_id=p_location AND logical_key=action_key AND status='queued' AND attempted_at IS NULL;
  RETURN crm_snapshot(p_location);
 ELSE
  SELECT * INTO o FROM crm_outbox WHERE id=(p_command->>'message_id')::uuid AND thread_id=t.id AND location_id=p_location FOR UPDATE;
  IF NOT FOUND OR o.author<>'staff' OR o.attempted_at IS NOT NULL OR o.provider_sid IS NOT NULL OR o.status NOT IN ('queued','held') OR
   EXISTS(SELECT 1 FROM crm_pilot_attempts WHERE outbox_id=o.id AND phase IN ('attempting','finished'))
   THEN RAISE EXCEPTION 'Only unattempted pending messages can be changed; uncertain outcomes require reconciliation'; END IF;
  IF p.location_id IS NOT NULL AND auth.uid()<>p.operator_id THEN RAISE EXCEPTION 'Designated staff operator required'; END IF;
  IF k='cancel_message' THEN
   UPDATE crm_outbox SET status='suppressed',reason='Cancelled by staff' WHERE id=o.id;
  ELSE
   IF d->>'hold'='STOP' OR NOT crm_reply_identity_allowed(d) OR NOT COALESCE((d->>'consent')::boolean,false) THEN RAISE EXCEPTION 'Review contact permission before sending'; END IF;
   UPDATE crm_outbox SET status='queued',reason=NULL,scheduled_at=NULL,revision=(d->>'revision')::int,logical_key=action_key WHERE id=o.id;
   DELETE FROM crm_pilot_attempts WHERE outbox_id=o.id AND phase IN ('prepared','blocked');
  END IF;
 END IF;
 INSERT INTO crm_actions(tenant_id,location_id,key,thread_id,payload,actor)
 VALUES(l.tenant_id,p_location,action_key,t.id,effective,auth.uid());
 RETURN crm_snapshot(p_location);
END; $$;


ALTER FUNCTION "public"."crm_execute"("p_location" "uuid", "p_command" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_execute_before_experience"("p_location" "uuid", "p_command" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
 IF p_command->>'kind'='workflow' AND NOT crm_suite_manager(p_location) THEN RAISE EXCEPTION 'Manager permission required'; END IF;
 RETURN crm_execute_inquiry(p_location,p_command);
END; $$;


ALTER FUNCTION "public"."crm_execute_before_experience"("p_location" "uuid", "p_command" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_execute_core"("p_location" "uuid", "p_command" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
<<crm_action>>
DECLARE
 l crm_locations%ROWTYPE; t crm_threads%ROWTYPE; d jsonb; a crm_actions%ROWTYPE;
 k text:=p_command->>'kind'; txt text:=trim(COALESCE(p_command->>'text','')); v_key text:=p_command->>'key';
 s crm_evaluation_openings%ROWTYPE; b bookings%ROWTYPE; o crm_outbox%ROWTYPE;
 snap jsonb; sim boolean; reason text; ev jsonb; now_local int; wf jsonb;
 v_author text:=CASE WHEN p_command->>'source'='agent' THEN 'agent' ELSE 'staff' END;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT FOUND OR NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 IF NULLIF(trim(v_key),'') IS NULL OR length(v_key)>200 THEN RAISE EXCEPTION 'Stable action key required'; END IF;
 -- Same lock order as the scheduler; survives restarts, coordinates phone/SMS/staff.
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||p_location::text,0));
 SELECT * INTO a FROM crm_actions WHERE location_id=p_location AND key=v_key;
 IF FOUND THEN
  IF a.payload IS DISTINCT FROM p_command THEN RAISE EXCEPTION 'Action key reused with different arguments'; END IF;
  RETURN crm_snapshot(p_location);
 END IF;
 sim:=l.connection='simulated';
 IF v_author='agent' AND k NOT IN ('find_slots','offer_slots','save_sms','book','send','dispatch','reconcile','callback') THEN
  RAISE EXCEPTION 'Assistant action not authorized'; END IF;
 IF k='workflow' THEN
  IF txt='' OR txt~'\[[^]]*\]|\{\{' OR length(txt)>1600
    OR COALESCE((p_command->>'delay_minutes')::int,0) NOT BETWEEN 1 AND 43200
    OR COALESCE(p_command->>'authority','') NOT IN ('draft','delegated') THEN RAISE EXCEPTION 'Valid wording, delay and authority required'; END IF;
  IF p_command->>'authority'='delegated' AND NOT sim THEN RAISE EXCEPTION 'Delegation is isolated-preview only'; END IF;
  wf:=l.workflow||jsonb_build_object('version',(l.workflow->>'version')::int+1,'wording',txt,
   'delay_minutes',(p_command->>'delay_minutes')::int,'enabled',COALESCE((p_command->>'enabled')::boolean,false),
   'authority',p_command->>'authority','history',(l.workflow->'history')||jsonb_build_object('at',now(),'actor',auth.uid(),'version',(l.workflow->>'version')::int+1,'reason','Staff version saved; active runs retain wording and version'));
  UPDATE crm_locations SET workflow=wf WHERE location_id=p_location;
  -- Pause suppresses queued automation; resume never releases an old queue.
  IF NOT (wf->>'enabled')::boolean THEN UPDATE crm_outbox SET status='suppressed',reason='Workflow paused' WHERE location_id=p_location AND author<>'staff' AND status='queued'; END IF;
 ELSIF k='tick' THEN
  FOR t IN SELECT * FROM crm_threads WHERE location_id=p_location AND data->'nurture'->>'status'='waiting'
    AND (data->'nurture'->>'due')::timestamptz<=now() FOR UPDATE LOOP
   d:=t.data; reason:=NULL;
   IF d->'booking'<>'null'::jsonb THEN reason:='Verified booking';
   ELSIF d->>'hold' IS NOT NULL THEN reason:=d->>'hold';
   ELSIF NOT (l.workflow->>'enabled')::boolean THEN reason:='Workflow paused';
   ELSIF NOT (d->>'consent')::boolean OR NOT (d->>'verified')::boolean THEN reason:='Consent or guardian verification required';
   END IF;
   IF reason IS NULL THEN
    INSERT INTO crm_outbox(tenant_id,location_id,thread_id,logical_key,revision,author,body)
    VALUES(l.tenant_id,p_location,t.id,'nurture:'||t.id,(d->>'revision')::int,'workflow',d->'nurture'->>'wording') ON CONFLICT DO NOTHING;
    reason:='Prepared once; dispatch rechecks eligibility';
   END IF;
   UPDATE crm_threads SET data=jsonb_set(jsonb_set(d,'{nurture,status}','"review"'),'{nurture,reason}',to_jsonb(reason))
    ||jsonb_build_object('events',(d->'events')||crm_event('workflow','workflow',reason,'review',sim)) WHERE id=t.id;
  END LOOP;
 ELSE
  SELECT * INTO t FROM crm_threads WHERE id=(p_command->>'thread_id')::uuid AND location_id=p_location FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conversation not found'; END IF;
  d:=t.data;
  IF v_author='agent' AND k IN ('book','send') AND
   (NOT sim OR NOT (l.workflow->>'enabled')::boolean OR l.workflow->>'authority'<>'delegated'
    OR d->>'hold' IS NOT NULL OR NOT (d->>'consent')::boolean OR NOT (d->>'verified')::boolean)
  THEN RAISE EXCEPTION 'Delegated authority denied at action boundary'; END IF;
  IF k NOT IN ('dispatch','reconcile') AND (p_command->>'revision')::int IS DISTINCT FROM (d->>'revision')::int THEN
   RAISE EXCEPTION 'Conversation changed. Reload and review your draft.'; END IF;
  CASE k
  WHEN 'save_sms' THEN d:=jsonb_set(d,'{sms_draft}',to_jsonb(left(txt,1600)));
  WHEN 'save_note' THEN d:=jsonb_set(d,'{note_draft}',to_jsonb(left(txt,4000)));
  WHEN 'note' THEN
   IF txt='' THEN RAISE EXCEPTION 'Note required'; END IF;
   d:=d||jsonb_build_object('note_draft','','events',(d->'events')||crm_event('private note','staff',left(txt,4000),'saved',sim));
  WHEN 'consent' THEN
   IF txt='' THEN RAISE EXCEPTION 'Document channel, purpose and permission source'; END IF;
   IF d->>'hold'='STOP' THEN RAISE EXCEPTION 'STOP requires separately approved re-opt-in; cannot be cleared here'; END IF;
   IF COALESCE(p_command->>'channel','sms') NOT IN ('sms','voice') THEN RAISE EXCEPTION 'Unknown consent channel'; END IF;
   d:=d||jsonb_build_object(CASE WHEN p_command->>'channel'='voice' THEN 'voice_consent' ELSE 'consent' END,true,
    'events',(d->'events')||crm_event('permission','staff',txt,COALESCE(p_command->>'channel','sms')||' inquiry permission recorded',sim));
  WHEN 'resolve' THEN
   IF txt='' THEN RAISE EXCEPTION 'Guardian verification evidence required'; END IF;
   IF p_command ? 'parent_name' OR p_command ? 'athlete_name' OR p_command ? 'athlete_age' THEN
    IF NULLIF(trim(p_command->>'parent_name'),'') IS NULL OR length(p_command->>'parent_name')>120
     OR NULLIF(trim(p_command->>'athlete_name'),'') IS NULL OR length(p_command->>'athlete_name')>120
     OR NOT COALESCE((p_command->>'athlete_age')::int BETWEEN 1 AND 120,false)
     THEN RAISE EXCEPTION 'Verified parent, athlete and valid age required'; END IF;
    d:=d||jsonb_build_object('parent',trim(p_command->>'parent_name'),'athlete',trim(p_command->>'athlete_name'),'age',(p_command->>'athlete_age')::int);
   END IF;
   IF p_command->>'recipient_timezone' IS NOT NULL THEN
    IF NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=p_command->>'recipient_timezone') THEN RAISE EXCEPTION 'Valid recipient timezone required'; END IF;
    d:=jsonb_set(d,'{recipient_timezone}',to_jsonb(p_command->>'recipient_timezone'));
   END IF;
   IF (p_command->>'verified_family_id' IS NULL)<>(p_command->>'verified_kid_id' IS NULL) THEN
    RAISE EXCEPTION 'Select both canonical family and athlete, or leave both unlinked'; END IF;
   IF p_command->>'verified_family_id' IS NOT NULL THEN
    IF t.kid_id IS NOT NULL AND t.kid_id<>(p_command->>'verified_kid_id')::uuid
     AND EXISTS(SELECT 1 FROM bookings WHERE crm_prospect_id=t.id AND status IN ('confirmed','completed'))
     THEN RAISE EXCEPTION 'A booked athlete cannot be silently switched to a sibling; use native booking correction'; END IF;
    IF NOT EXISTS(SELECT 1 FROM families f JOIN kids c ON c.family_id=f.id WHERE f.id=(p_command->>'verified_family_id')::uuid AND c.id=(p_command->>'verified_kid_id')::uuid AND f.tenant_id=l.tenant_id AND f.primary_location_id=p_location)
    THEN RAISE EXCEPTION 'Canonical family and athlete must match this location'; END IF;
    UPDATE crm_threads SET family_id=(p_command->>'verified_family_id')::uuid,kid_id=(p_command->>'verified_kid_id')::uuid WHERE id=t.id;
   END IF;
   d:=d||jsonb_build_object('verified',true,'events',(d->'events')||crm_event('identity','staff',txt,'guardian verified; no outreach permission inferred',sim));
  WHEN 'takeover' THEN
   IF d->>'hold' IS DISTINCT FROM 'STOP' THEN d:=jsonb_set(d,'{hold}','"human"'); END IF;
   d:=d||jsonb_build_object('owner',auth.uid(),'events',(d->'events')||crm_event('handoff','staff','Staff took over. Unsent assistant activity paused.','held',sim));
   IF d->'callback'<>'null'::jsonb THEN d:=jsonb_set(d,'{callback,owner}',to_jsonb(auth.uid()::text)); END IF;
   UPDATE crm_outbox SET status='suppressed',reason='Staff takeover' WHERE thread_id=t.id AND author<>'staff' AND status='queued';
  WHEN 'callback' THEN
   IF d->'callback'='null'::jsonb THEN
    d:=d||jsonb_build_object('callback',jsonb_build_object('id',gen_random_uuid(),'reason',COALESCE(NULLIF(txt,''),'Parent requests coach'),'question',(SELECT e->>'body' FROM jsonb_array_elements(d->'events') e WHERE e->>'author'='parent' ORDER BY e->>'at' DESC LIMIT 1),'due',now()+interval '1 hour','status','due','owner',auth.uid()));
   END IF;
   IF d->>'hold' IS DISTINCT FROM 'STOP' THEN d:=jsonb_set(d,'{hold}','"human"'); END IF;
   d:=jsonb_set(d,'{callback,owner}',to_jsonb(auth.uid()::text));
   IF v_author='staff' AND txt<>'' THEN d:=jsonb_set(d,'{callback,reason}',to_jsonb(txt)); END IF;
   IF d->'callback'->>'status'='unassigned' THEN d:=jsonb_set(d,'{callback,status}','"due"'); END IF;
   d:=d||jsonb_build_object('owner',auth.uid(),'events',(d->'events')||crm_event('callback',v_author,'One assigned coach callback retained; unsent automation paused.','assigned',sim));
   UPDATE crm_outbox SET status='suppressed',reason='Coach callback' WHERE thread_id=t.id AND author<>'staff' AND status='queued';
  WHEN 'find_slots' THEN
   snap:=crm_snapshot(p_location);
   d:=d||jsonb_build_object('offered',(SELECT COALESCE(jsonb_agg(v->>'id'),'[]') FROM jsonb_array_elements(snap->'slots') v WHERE (v->>'available')::boolean),
    'events',(d->'events')||crm_event('availability','staff','Eligible facility openings inspected; no reservation made.','draft',sim));
  WHEN 'offer_slots' THEN
   snap:=crm_snapshot(p_location);
   SELECT string_agg(to_char((v->>'starts_at')::timestamptz AT TIME ZONE l.timezone,'Dy Mon DD HH24:MI'),' or '),
    COALESCE(jsonb_agg(v->>'id'),'[]') INTO txt,ev FROM jsonb_array_elements(snap->'slots') v WHERE (v->>'available')::boolean;
   IF txt IS NULL THEN RAISE EXCEPTION 'No eligible openings. Ask staff to configure availability.'; END IF;
   d:=d||jsonb_build_object('offered',ev,'sms_draft','Available evaluations: '||txt||' ('||l.timezone||'). Which works for you?');
  WHEN 'select_slot' THEN
   IF NOT sim THEN RAISE EXCEPTION 'Controlled parent selection is preview only'; END IF;
   IF NOT (d->'offered') ? (p_command->>'slot_id') THEN RAISE EXCEPTION 'Select an offered opening'; END IF;
   d:=d||jsonb_build_object('selection',p_command->>'slot_id','events',(d->'events')||crm_event('parent SMS','parent','I choose the offered opening.','simulated inbound selection',true));
  WHEN 'book' THEN
   IF NOT (d->>'verified')::boolean THEN RAISE EXCEPTION 'Resolve guardian ambiguity before booking'; END IF;
   IF v_author='agent' AND (d->>'selection' IS NULL OR d->>'selection' IS DISTINCT FROM p_command->>'slot_id') THEN RAISE EXCEPTION 'Parent selection required'; END IF;
   IF t.kid_id IS NOT NULL AND EXISTS(SELECT 1 FROM memberships WHERE kid_id=t.kid_id AND tenant_id=l.tenant_id AND status='active') THEN
    RAISE EXCEPTION 'Enrolled athlete: use the existing entitled booking path. CRM will observe its booking.'; END IF;
    SELECT existing.* INTO b FROM bookings existing
     WHERE existing.crm_prospect_id=t.id AND existing.tenant_id=l.tenant_id AND existing.location_id=p_location
      AND existing.status IN ('confirmed','completed')
      AND EXISTS(SELECT 1 FROM crm_evaluation_services es WHERE es.tenant_id=existing.tenant_id
       AND es.location_id=existing.location_id AND es.session_type_id=existing.session_type_id);
    IF NOT FOUND AND t.kid_id IS NOT NULL THEN
     SELECT existing.* INTO b FROM bookings existing
      WHERE existing.kid_id=t.kid_id AND existing.tenant_id=l.tenant_id AND existing.location_id=p_location
       AND existing.status='confirmed' AND existing.scheduled_start>now()
       AND EXISTS(SELECT 1 FROM crm_evaluation_services es WHERE es.tenant_id=existing.tenant_id
        AND es.location_id=existing.location_id AND es.session_type_id=existing.session_type_id)
      ORDER BY existing.scheduled_start LIMIT 1;
    END IF;
   IF b.id IS NULL THEN
    SELECT * INTO s FROM crm_evaluation_openings WHERE id=(p_command->>'slot_id')::uuid AND location_id=p_location;
    snap:=crm_snapshot(p_location);
    IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(snap->'slots') v WHERE v->>'id'=s.id::text AND (v->>'available')::boolean) THEN RAISE EXCEPTION 'Opening no longer available. Refresh for current alternatives.'; END IF;
    -- This is an explicitly reviewed prospect evaluation, NOT a paid lesson
    -- or membership entitlement. Shared reservation triggers enforce resources.
    INSERT INTO bookings(tenant_id,location_id,kid_id,crm_prospect_id,coach_id,session_type_id,scheduled_start,scheduled_end,cage_number,status,notes)
    VALUES(l.tenant_id,p_location,t.kid_id,t.id,s.coach_id,s.session_type_id,s.starts_at,s.ends_at,s.cage_number,'confirmed','Staff CRM prospect evaluation') RETURNING * INTO b;
   END IF;
   SELECT data INTO d FROM crm_threads WHERE id=t.id; -- authoritative booking observer
   d:=d||jsonb_build_object('stage','Evaluation booked','booking',jsonb_build_object('id',b.id,'starts_at',b.scheduled_start,'status',b.status),
    'nurture',(d->'nurture')||jsonb_build_object('status','stopped','reason','Verified canonical booking '||b.id),
    'sms_draft','Your evaluation is confirmed for '||to_char(b.scheduled_start AT TIME ZONE l.timezone,'Dy Mon DD HH24:MI')||' ('||l.timezone||').');
  WHEN 'send' THEN
   IF txt='' OR txt~'\[[^]]*\]|\{\{' OR length(txt)>1600 THEN RAISE EXCEPTION 'Blank or unresolved SMS rejected'; END IF;
   IF EXISTS(SELECT 1 FROM crm_outbox WHERE thread_id=t.id AND body=txt AND status='unknown') THEN
    RAISE EXCEPTION 'Previous send outcome unknown; reconcile before another attempt'; END IF;
   INSERT INTO crm_outbox(tenant_id,location_id,thread_id,logical_key,revision,author,body,purpose)
   VALUES(l.tenant_id,p_location,t.id,CASE WHEN v_author='agent' AND d->'booking'<>'null'::jsonb THEN 'confirmation:'||(d->'booking'->>'id') ELSE v_key END,
   (d->>'revision')::int+1,v_author,txt,CASE WHEN d->'booking'<>'null'::jsonb THEN 'confirmation' ELSE 'inquiry' END) ON CONFLICT DO NOTHING;
   d:=d||jsonb_build_object('sms_draft','','events',(d->'events')||crm_event('parent SMS',v_author,txt,'queued for permission check; not delivered',sim));
  WHEN 'assist' THEN
   -- The model runner is external to this transaction; missing model is a
   -- durable human handoff, never a fabricated assistant answer.
   d:=d||jsonb_build_object('events',(d->'events')||crm_event('assistant','agent','Model unavailable. Manual reply and scheduling remain available.','staff review required',sim));
   IF d->'callback'='null'::jsonb THEN d:=d||jsonb_build_object('callback',jsonb_build_object('id',gen_random_uuid(),'reason','Assistant unavailable','question','Review latest parent question','due',now()+interval '1 hour','status','due','owner',auth.uid())); END IF;
  WHEN 'call' THEN
   IF l.connection='missing' THEN RAISE EXCEPTION 'Location phone connection missing; no call placed'; END IF;
   IF NOT sim THEN RAISE EXCEPTION 'Staff-only Twilio rehearsal not activated'; END IF;
   IF NOT (d->>'verified')::boolean OR NOT COALESCE((d->>'voice_consent')::boolean,false) OR d->>'hold'='STOP' THEN RAISE EXCEPTION 'Verified guardian voice permission required'; END IF;
   IF l.dispatch_policy IS NULL OR NULLIF(d->>'recipient_timezone','') IS NULL THEN RAISE EXCEPTION 'Approved voice timing and recipient timezone required'; END IF;
   IF extract(hour FROM now() AT TIME ZONE l.timezone) NOT BETWEEN (l.dispatch_policy->>'start_hour')::int AND (l.dispatch_policy->>'end_hour')::int-1
    OR extract(hour FROM now() AT TIME ZONE (d->>'recipient_timezone')) NOT BETWEEN (l.dispatch_policy->>'start_hour')::int AND (l.dispatch_policy->>'end_hour')::int-1
    OR crm_contact_attempt_count(p_location,t.id,t.phone)>=(l.dispatch_policy->>'daily_cap')::int
    THEN RAISE EXCEPTION 'Call timing or contact cap blocked'; END IF;
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(d->'events') e WHERE e->>'kind'='call' AND e->>'status'='initiated') THEN RAISE EXCEPTION 'Call already active'; END IF;
   INSERT INTO crm_outbox(tenant_id,location_id,thread_id,logical_key,revision,author,body,purpose,status,provider_sid,attempted_at)
   VALUES(l.tenant_id,p_location,t.id,v_key,(d->>'revision')::int,'staff','Staff call','call','initiated','SIM-CALL-'||v_key,now());
   d:=d||jsonb_build_object('events',(d->'events')||crm_event('call','staff','Staff call from '||l.sender,'initiated',true));
  WHEN 'call_outcome' THEN
   IF p_command->>'outcome' NOT IN ('completed','no-answer','busy','failed') OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(d->'events') e WHERE e->>'kind'='call' AND e->>'status'='initiated') THEN RAISE EXCEPTION 'Active call and valid outcome required'; END IF;
   d:=d||jsonb_build_object('events',(SELECT jsonb_agg(CASE WHEN e->>'kind'='call' AND e->>'status'='initiated' THEN e||jsonb_build_object('status',p_command->>'outcome') ELSE e END) FROM jsonb_array_elements(d->'events') e));
   UPDATE crm_outbox SET status=p_command->>'outcome' WHERE thread_id=t.id AND purpose='call' AND status='initiated';
   IF d->'callback'<>'null'::jsonb THEN d:=jsonb_set(d,'{callback,status}',to_jsonb(CASE WHEN p_command->>'outcome'='completed' THEN 'complete' ELSE 'due' END)); END IF;
  WHEN 'dispatch' THEN
   FOR o IN SELECT * FROM crm_outbox WHERE thread_id=t.id AND status='queued' ORDER BY created_at FOR UPDATE LOOP
    reason:=NULL;
    IF d->>'hold'='STOP' THEN reason:='STOP suppression';
    ELSIF NOT (COALESCE((d->>'verified')::boolean,false) OR (o.author='staff' AND crm_reply_identity_allowed(d))) THEN reason:='Contact details need review';
    ELSIF NOT (d->>'consent')::boolean THEN reason:='Missing SMS inquiry consent';
    ELSIF o.author<>'staff' AND d->>'hold' IS NOT NULL THEN reason:='Human hold';
    ELSIF o.revision<>(d->>'revision')::int THEN reason:='Thread revision changed; review required';
    ELSIF o.purpose='inquiry' AND d->'booking'<>'null'::jsonb THEN reason:='Verified booking stopped sales nurture';
    ELSIF o.author<>'staff' AND (NOT (l.workflow->>'enabled')::boolean OR l.workflow->>'authority'<>'delegated') THEN reason:='Draft authority; explicit staff review required';
    ELSIF l.connection='missing' THEN reason:='Location connection missing; draft retained';
    ELSIF NOT sim THEN reason:='Real outbound transport not activated; draft retained';
    ELSIF NULLIF(d->>'recipient_timezone','') IS NULL THEN reason:='Recipient timezone unresolved';
    ELSIF l.dispatch_policy IS NULL THEN reason:='Approved location dispatch policy required';
    ELSIF extract(hour FROM now() AT TIME ZONE l.timezone) NOT BETWEEN (l.dispatch_policy->>'start_hour')::int AND (l.dispatch_policy->>'end_hour')::int-1
      OR extract(hour FROM now() AT TIME ZONE (d->>'recipient_timezone')) NOT BETWEEN (l.dispatch_policy->>'start_hour')::int AND (l.dispatch_policy->>'end_hour')::int-1 THEN reason:='Outside approved local timing';
    ELSIF crm_contact_attempt_count(p_location,t.id,t.phone)>=(l.dispatch_policy->>'daily_cap')::int THEN reason:='Location daily contact cap';
    ELSIF o.body='' OR o.body~'\[[^]]*\]|\{\{' THEN reason:='Unresolved SMS content';
    END IF;
    IF reason IS NOT NULL THEN
     UPDATE crm_outbox SET status='suppressed',reason=crm_action.reason WHERE id=o.id;
     d:=d||jsonb_build_object('events',(d->'events')||crm_event('dispatch',o.author,reason,'suppressed; draft retained',sim),'sms_draft',o.body);
    ELSE
     -- Durable attempt before provider effects. This slice permits only the
     -- non-delivering double; uncertain real transport is never blindly retried.
     UPDATE crm_outbox SET status=CASE WHEN sim THEN 'accepted' ELSE 'unknown' END,provider_sid='SIM-'||id,attempted_at=now(),reason='Non-delivering adapter' WHERE id=o.id;
     d:=d||jsonb_build_object('events',(d->'events')||crm_event('parent SMS',o.author,o.body,CASE WHEN sim THEN 'simulated provider accepted — not delivered' ELSE 'unknown — reconcile, do not retry' END,sim));
    END IF;
   END LOOP;
  WHEN 'reconcile' THEN
   SELECT * INTO b FROM bookings WHERE crm_prospect_id=t.id AND status='confirmed';
   IF FOUND THEN d:=d||jsonb_build_object('booking',jsonb_build_object('id',b.id,'starts_at',b.scheduled_start,'status',b.status),'stage','Evaluation booked'); END IF;
   d:=d||jsonb_build_object('events',(d->'events')||crm_event('reconciliation','staff',CASE WHEN b.id IS NULL THEN 'No committed evaluation found; unknown sends remain held.' ELSE 'Authoritative booking found: '||b.id END,'checked',sim));
  ELSE RAISE EXCEPTION 'Unsupported CRM action';
  END CASE;
  d:=jsonb_set(d,'{revision}',to_jsonb((d->>'revision')::int+1));
  IF d->>'stage'='New inquiry' AND k IN ('send','callback','takeover') THEN d:=jsonb_set(d,'{stage}','"In follow-up"'); END IF;
  UPDATE crm_threads SET data=d WHERE id=t.id;
 END IF;
 INSERT INTO crm_actions(tenant_id,location_id,key,thread_id,payload,actor,result) VALUES(l.tenant_id,p_location,v_key,t.id,p_command,auth.uid(),
  jsonb_build_object('thread_revision',d->'revision','booking',d->'booking','kind',k));
 INSERT INTO crm_activity(tenant_id,location_id,thread_id,actor,kind,evidence) VALUES(l.tenant_id,p_location,t.id,auth.uid(),k,p_command-'text');
 RETURN crm_snapshot(p_location);
END; $$;


ALTER FUNCTION "public"."crm_execute_core"("p_location" "uuid", "p_command" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_execute_inquiry"("p_location" "uuid", "p_command" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE l crm_locations%ROWTYPE; p crm_pilot_config%ROWTYPE; t crm_threads%ROWTYPE; d jsonb; k text:=p_command->>'kind';
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT FOUND OR NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 SELECT * INTO p FROM crm_pilot_config WHERE location_id=p_location;
 IF p.location_id IS NOT NULL AND k IN ('send','call') AND
  (auth.uid()<>p.operator_id OR p_command->>'source'='agent') THEN
  RAISE EXCEPTION 'Designated staff operator must review outbound work'; END IF;
 IF p.location_id IS NOT NULL AND k='dispatch' THEN
  PERFORM crm_pilot_prepare(p_location,(p_command->>'thread_id')::uuid,false);
  RETURN crm_snapshot(p_location);
 ELSIF p.location_id IS NOT NULL AND k='call_outcome' THEN
  IF auth.uid()<>p.operator_id THEN RAISE EXCEPTION 'Designated staff operator required'; END IF;
  IF NOT EXISTS(SELECT 1 FROM crm_outbox WHERE thread_id=(p_command->>'thread_id')::uuid
   AND location_id=p_location AND purpose='call' AND attempted_at IS NOT NULL
   AND status IN ('accepted','unknown','initiated')) THEN RAISE EXCEPTION 'Attempted call required before recording an outcome'; END IF;
  d:=crm_execute_core(p_location,p_command);
  UPDATE crm_outbox SET status=p_command->>'outcome',reason='Explicit staff disposition; not inferred from bridge'
   WHERE thread_id=(p_command->>'thread_id')::uuid AND location_id=p_location AND purpose='call'
   AND status IN ('accepted','unknown','initiated');
  IF p_command->>'outcome'<>'completed' THEN
   UPDATE crm_threads SET data=jsonb_set(data,'{callback}',CASE WHEN data->'callback'='null'::jsonb THEN
    jsonb_build_object('id',gen_random_uuid(),'reason','Staff reported call not answered','question',
    'Staff callback required','due',now(),'status','due','owner',p.operator_id)
    ELSE (data->'callback')||'{"status":"due"}'::jsonb END)
    WHERE id=(p_command->>'thread_id')::uuid AND location_id=p_location;
  END IF;
  RETURN crm_snapshot(p_location);
 ELSIF p.location_id IS NOT NULL AND k='call' THEN
  IF auth.uid()<>p.operator_id OR p_command->>'source'='agent' THEN RAISE EXCEPTION 'Designated staff operator must initiate calls'; END IF;
  IF NULLIF(p_command->>'key','') IS NULL THEN RAISE EXCEPTION 'Stable call action key required'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
  PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||p_location::text,0));
  IF EXISTS(SELECT 1 FROM crm_actions WHERE location_id=p_location AND key=p_command->>'key' AND payload<>p_command) THEN
   RAISE EXCEPTION 'Action key reused with different arguments'; END IF;
  IF EXISTS(SELECT 1 FROM crm_actions WHERE location_id=p_location AND key=p_command->>'key') THEN RETURN crm_snapshot(p_location); END IF;
  SELECT * INTO t FROM crm_threads WHERE id=(p_command->>'thread_id')::uuid AND location_id=p_location FOR UPDATE;
  IF NOT FOUND OR (p_command->>'revision')::int IS DISTINCT FROM (t.data->>'revision')::int THEN RAISE EXCEPTION 'Conversation changed; review required'; END IF;
  IF EXISTS(SELECT 1 FROM crm_outbox WHERE thread_id=t.id AND purpose='call' AND status IN ('queued','accepted','unknown','initiated')) THEN RAISE EXCEPTION 'Call attempt already active or uncertain'; END IF;
  d:=t.data||jsonb_build_object('revision',(t.data->>'revision')::int+1,
   'events',(t.data->'events')||crm_event('call','staff','Staff-reviewed facility call queued','initiated',l.connection='simulated'));
  INSERT INTO crm_outbox(tenant_id,location_id,thread_id,logical_key,revision,author,body,purpose)
   VALUES(l.tenant_id,p_location,t.id,p_command->>'key',(d->>'revision')::int,'staff','Staff-reviewed facility call','call');
  UPDATE crm_threads SET data=d WHERE id=t.id;
  INSERT INTO crm_actions(tenant_id,location_id,key,thread_id,payload,actor) VALUES(l.tenant_id,p_location,p_command->>'key',t.id,p_command,auth.uid());
  RETURN crm_snapshot(p_location);
 END IF;
 RETURN crm_execute_core(p_location,p_command);
END; $$;


ALTER FUNCTION "public"."crm_execute_inquiry"("p_location" "uuid", "p_command" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_google_reply_reason"("p_location" "uuid", "p_thread" "uuid", "p_email" "text", "p_policy" "jsonb") RETURNS "text"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE l crm_locations%ROWTYPE; t crm_threads%ROWTYPE; hours integer; attempts integer; tz text;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 SELECT * INTO t FROM crm_threads WHERE id=p_thread AND location_id=p_location AND tenant_id=l.tenant_id;
 IF t.id IS NULL OR NOT crm_reply_identity_allowed(t.data) THEN RETURN 'Reviewed private contact required'; END IF;
 IF t.data->>'hold'='STOP' THEN RETURN 'STOP suppresses this reply'; END IF;
 IF NULLIF(p_policy->>'approval','') IS NULL THEN RETURN 'Approved email contact policy required'; END IF;
 tz:=t.data->>'recipient_timezone';
 IF NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=tz) THEN RETURN 'Recipient timezone unresolved'; END IF;
 hours:=extract(hour FROM now() AT TIME ZONE l.timezone);
 IF hours<(p_policy->>'start_hour')::int OR hours>=(p_policy->>'end_hour')::int THEN RETURN 'Outside approved facility email contact hours'; END IF;
 hours:=extract(hour FROM now() AT TIME ZONE tz);
 IF hours<(p_policy->>'start_hour')::int OR hours>=(p_policy->>'end_hour')::int THEN RETURN 'Outside approved recipient email contact hours'; END IF;
 attempts:=crm_contact_attempt_count(p_location,t.id,t.phone,p_email);
 IF attempts >= COALESCE((p_policy->>'daily_cap')::int,0) THEN RETURN 'Approved staff contact cap reached'; END IF;
 RETURN NULL;
END; $$;


ALTER FUNCTION "public"."crm_google_reply_reason"("p_location" "uuid", "p_thread" "uuid", "p_email" "text", "p_policy" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_ingress"("p_provider" "text", "p_event_id" "text", "p_source" "uuid", "p_payload" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
<<ingress>>
DECLARE s crm_suite_records%ROWTYPE; e crm_ingress_events%ROWTYPE; tid uuid; reason text;
BEGIN
 IF auth.jwt()->>'role' IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Verified ingress server required'; END IF;
 IF p_provider NOT IN ('meta','native') OR COALESCE(length(p_event_id),0) NOT BETWEEN 1 AND 180 OR octet_length(p_payload::text)>16384 THEN RAISE EXCEPTION 'Bounded source event identity required'; END IF;
 SELECT * INTO s FROM crm_suite_records WHERE id=p_source AND kind='source' AND data->>'kind'=p_provider AND COALESCE((data->>'enabled')::boolean,false);
 PERFORM pg_advisory_xact_lock(hashtextextended('crm-ingress:'||p_provider||':'||p_event_id,0));
 -- Unknown/unmapped events retain evidence server-side; no location is guessed.
 INSERT INTO crm_ingress_events(provider,event_id,source_id,location_id,payload)
 VALUES(p_provider,p_event_id,s.id,s.location_id,p_payload) ON CONFLICT DO NOTHING;
 SELECT * INTO e FROM crm_ingress_events WHERE provider=p_provider AND event_id=p_event_id FOR UPDATE;
 IF e.status='committed' THEN
  IF e.source_id IS DISTINCT FROM s.id OR (e.payload<>p_payload AND NOT COALESCE((p_payload->>'_pending')::boolean,false)) THEN RAISE EXCEPTION 'Source event identity collision'; END IF;
  RETURN jsonb_build_object('duplicate',true,'committed',true,'thread_id',e.thread_id);
 END IF;
 IF e.source_id IS DISTINCT FROM s.id AND NOT (e.source_id IS NULL AND s.data->>'page_id'=e.payload->>'page_id'
  AND s.data->>'form_id'=e.payload->>'form_id') THEN RAISE EXCEPTION 'Source mapping changed without matching verified page/form'; END IF;
 IF e.payload<>p_payload THEN
  UPDATE crm_ingress_events SET history=history||jsonb_build_array(jsonb_build_object('at',now(),'payload',payload,'reason',crm_ingress_events.reason)),
   payload=p_payload,source_id=s.id,location_id=s.location_id WHERE provider=p_provider AND event_id=p_event_id;
 END IF;
 IF s.id IS NULL THEN reason:='Unmapped or disabled source; approved mapping required';
 ELSIF COALESCE((p_payload->>'_pending')::boolean,false) THEN reason:='Approved test event received; awaiting bounded provider retrieval';
 ELSE
  BEGIN
   PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||s.tenant_id::text,0));
   PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||s.location_id::text,0));
   tid:=crm_suite_intake(s.location_id,p_payload||jsonb_build_object('source',p_provider,'source_id',p_event_id));
   PERFORM crm_suite_emit(s.location_id,'lead_created',tid,'source:'||p_provider||':'||p_event_id);
  EXCEPTION WHEN OTHERS THEN
   reason:='Approved fields incomplete or conflicted; staff review required';
  END;
 END IF;
 UPDATE crm_ingress_events SET status=CASE WHEN tid IS NULL THEN 'held' ELSE 'committed' END,
  thread_id=tid,reason=ingress.reason,updated_at=now() WHERE provider=p_provider AND event_id=p_event_id;
 IF s.id IS NOT NULL THEN
  UPDATE crm_suite_records SET data=data||jsonb_build_object('last_event_at',now(),
   'status',CASE WHEN tid IS NULL THEN 'held' ELSE 'event committed' END,'reason',COALESCE(reason,'Source identity reconciled; no outbound consent inferred')),updated_at=now() WHERE id=s.id;
  IF tid IS NULL THEN PERFORM crm_suite_record(s.location_id,'match','ingress:'||p_provider||':'||p_event_id,
   jsonb_build_object('status','held','reason',reason,'source_event_id',p_event_id,'next_action','Review authorized source fields, correct mapping and replay')); END IF;
 END IF;
 RETURN jsonb_build_object('committed',tid IS NOT NULL,'held',tid IS NULL,'thread_id',tid);
END; $$;


ALTER FUNCTION "public"."crm_ingress"("p_provider" "text", "p_event_id" "text", "p_source" "uuid", "p_payload" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_lead_booking_allow"("p_slug" "text", "p_phone" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $_$
DECLARE
  v_day date := (now() AT TIME ZONE 'utc')::date;
  v_phone integer;
  v_slug integer;
BEGIN
  IF COALESCE(auth.jwt()->>'role', '') IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'permission denied';
  END IF;
  IF COALESCE(p_slug, '') !~ '^[a-z0-9][a-z0-9-]{2,99}$'
     OR COALESCE(p_phone, '') !~ '^\+[1-9][0-9]{7,14}$' THEN
    RAISE EXCEPTION 'Calendar slug and phone required';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('lead-book-slug:' || lower(p_slug), 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('lead-book-phone:' || md5(p_phone), 0));
  DELETE FROM crm_lead_booking_limits WHERE day < v_day - 14;
  SELECT attempts INTO v_phone FROM crm_lead_booking_limits
    WHERE bucket = 'phone' AND subject_hash = md5(p_phone) AND day = v_day;
  SELECT attempts INTO v_slug FROM crm_lead_booking_limits
    WHERE bucket = 'slug' AND subject_hash = md5(lower(p_slug)) AND day = v_day;
  IF COALESCE(v_phone, 0) >= 6 OR COALESCE(v_slug, 0) >= 80 THEN
    RAISE EXCEPTION 'booking_limit';
  END IF;
  INSERT INTO crm_lead_booking_limits(bucket, subject_hash, day, attempts)
  VALUES ('phone', md5(p_phone), v_day, 1)
  ON CONFLICT (bucket, subject_hash, day)
  DO UPDATE SET attempts = crm_lead_booking_limits.attempts + 1, updated_at = now();
  INSERT INTO crm_lead_booking_limits(bucket, subject_hash, day, attempts)
  VALUES ('slug', md5(lower(p_slug)), v_day, 1)
  ON CONFLICT (bucket, subject_hash, day)
  DO UPDATE SET attempts = crm_lead_booking_limits.attempts + 1, updated_at = now();
END; $_$;


ALTER FUNCTION "public"."crm_lead_booking_allow"("p_slug" "text", "p_phone" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_lead_conflict_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE pre integer:=0; post integer:=0;
BEGIN
 IF NEW.status IN ('cancelled','no_show') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND ROW(NEW.coach_id,NEW.cage_number,NEW.location_id,NEW.scheduled_start,NEW.scheduled_end,NEW.status,NEW.lead_appointment_id)
   IS NOT DISTINCT FROM ROW(OLD.coach_id,OLD.cage_number,OLD.location_id,OLD.scheduled_start,OLD.scheduled_end,OLD.status,OLD.lead_appointment_id)
 THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||NEW.tenant_id::text,0));
 SELECT before_minutes,after_minutes INTO pre,post FROM crm_lead_appointments WHERE id=NEW.lead_appointment_id;
 IF EXISTS(SELECT 1 FROM bookings b LEFT JOIN crm_lead_appointments a ON a.id=b.lead_appointment_id
   WHERE b.tenant_id=NEW.tenant_id AND b.id<>NEW.id AND b.status NOT IN ('cancelled','no_show')
   AND (NEW.lead_appointment_id IS NOT NULL OR b.lead_appointment_id IS NOT NULL)
   AND (b.coach_id=NEW.coach_id OR (b.location_id=NEW.location_id AND b.cage_number=NEW.cage_number))
   AND b.scheduled_start-make_interval(mins=>COALESCE(a.before_minutes,0))<NEW.scheduled_end+make_interval(mins=>COALESCE(post,0))
   AND b.scheduled_end+make_interval(mins=>COALESCE(a.after_minutes,0))>NEW.scheduled_start-make_interval(mins=>COALESCE(pre,0)))
 THEN RAISE EXCEPTION 'lead_or_member_resource_conflict'; END IF;
 RETURN NEW;
END; $$;


ALTER FUNCTION "public"."crm_lead_conflict_guard"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_lead_execute"("p_slug" "text", "p_cmd" "jsonb", "p_hash" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE result jsonb; tenant uuid; previous text:=current_setting('app.booking_cancellation',true);
BEGIN
 -- Lock before the adapter loads configuration. A save committed while a
 -- booking waits must not leave it reserving the old duration/buffer snapshot.
 SELECT tenant_id INTO tenant FROM crm_lead_calendars WHERE slug=p_slug;
 IF tenant IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||tenant::text,0)); END IF;
 IF p_cmd->>'kind'='cancel' THEN PERFORM set_config('app.booking_cancellation','on',true); END IF;
 result:=crm_lead_execute_reservation(p_slug,p_cmd,p_hash);
 PERFORM set_config('app.booking_cancellation',COALESCE(previous,'off'),true);
 RETURN result;
END; $$;


ALTER FUNCTION "public"."crm_lead_execute"("p_slug" "text", "p_cmd" "jsonb", "p_hash" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."crm_lead_execute"("p_slug" "text", "p_cmd" "jsonb", "p_hash" "text") IS 'Calendar configuration is read under the common reservation lock. EXECUTE is granted to service_role only for the portal public-booking adapter. anon and authenticated stay revoked. This reverses the deliberate service_role revoke and is not a public API.';



CREATE OR REPLACE FUNCTION "public"."crm_lead_execute_reservation"("p_slug" "text", "p_cmd" "jsonb", "p_hash" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $_$
DECLARE c crm_lead_calendars%ROWTYPE; a crm_lead_appointments%ROWTYPE; r crm_lead_receipts%ROWTYPE;
 bid uuid:=gen_random_uuid(); tid uuid; host uuid; starts timestamptz; ident uuid; claims text;
BEGIN
 SELECT * INTO c FROM crm_lead_calendars WHERE slug=p_slug;
 IF NOT FOUND THEN RAISE EXCEPTION 'Calendar unavailable'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||c.tenant_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||c.location_id::text,0));
 IF p_cmd->>'kind'='book' THEN
   SELECT * INTO a FROM crm_lead_appointments WHERE request_key=(p_cmd->>'key')::uuid;
   IF FOUND THEN
     IF a.calendar_id<>c.id OR a.payload<>p_cmd OR a.token_hash<>p_hash THEN RAISE EXCEPTION 'Booking key reused'; END IF;
     RETURN crm_lead_summary(a.id);
   END IF;
   IF COALESCE(length(p_cmd->>'email'),0)>254 OR COALESCE(p_cmd->>'email','')!~'^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
   THEN RAISE EXCEPTION 'Valid email required'; END IF;
   starts:=(p_cmd->>'starts_at')::timestamptz;
   SELECT * INTO host FROM crm_calendar_hosts(c.id,starts) LIMIT 1;
   IF host IS NULL THEN RAISE EXCEPTION 'Slot no longer available'; END IF;
   -- Service-role claims are scoped to this internal intake only, restored before return.
   -- No workflow emit: calendar booking must never start live outreach.
   claims:=current_setting('request.jwt.claims',true);
   PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
   tid:=crm_suite_intake(c.location_id,(p_cmd-ARRAY['kind','key','starts_at'])||jsonb_build_object(
     'source','lead calendar','source_id',p_cmd->>'key','program',c.data->>'name'));
   PERFORM set_config('request.jwt.claims',COALESCE(claims,'{}'),true);
   UPDATE crm_threads SET data=data||jsonb_build_object('email',p_cmd->>'email') WHERE id=tid;
   ident:=gen_random_uuid();
   INSERT INTO crm_lead_appointments VALUES(ident,c.id,tid,p_hash,(p_cmd->>'key')::uuid,p_cmd,
     (c.data->>'before')::int,(c.data->>'after')::int,bid,c.data);
   INSERT INTO bookings(id,tenant_id,location_id,crm_prospect_id,coach_id,session_type_id,cage_number,
     scheduled_start,scheduled_end,status,lead_appointment_id)
   VALUES(bid,c.tenant_id,c.location_id,tid,host,(c.data->>'service_id')::uuid,c.data->>'cage',
     starts,starts+make_interval(mins=>(c.data->>'duration')::int),'confirmed',ident);
 ELSE
   SELECT * INTO a FROM crm_lead_appointments WHERE token_hash=p_hash AND calendar_id=c.id;
   IF NOT FOUND THEN RAISE EXCEPTION 'Management link invalid'; END IF;
   IF p_cmd->>'kind'='manage' THEN RETURN crm_lead_summary(a.id); END IF;
   SELECT * INTO r FROM crm_lead_receipts WHERE appointment_id=a.id AND key=(p_cmd->>'key')::uuid;
   IF FOUND THEN
     IF r.payload<>p_cmd THEN RAISE EXCEPTION 'Action key reused'; END IF;
     RETURN r.result;
   END IF;
   IF NOT EXISTS(SELECT 1 FROM bookings WHERE id=a.booking_id AND status='confirmed' AND scheduled_start>now())
   THEN RAISE EXCEPTION 'Only upcoming confirmed appointments can change'; END IF;
   IF p_cmd->>'kind'='cancel' THEN
     UPDATE bookings SET status='cancelled',cancelled_at=now(),cancellation_reason='Prospect management link' WHERE id=a.booking_id;
   ELSIF p_cmd->>'kind'='reschedule' THEN
     starts:=(p_cmd->>'starts_at')::timestamptz;
     SELECT * INTO host FROM crm_calendar_hosts(c.id,starts,a.booking_id) LIMIT 1;
     IF host IS NULL THEN RAISE EXCEPTION 'Slot no longer available'; END IF;
     -- Snapshot new buffers; conflict check runs on the following booking write.
     UPDATE crm_lead_appointments SET before_minutes=(c.data->>'before')::int,after_minutes=(c.data->>'after')::int WHERE id=a.id;
     UPDATE bookings SET scheduled_start=starts,scheduled_end=starts+make_interval(mins=>(c.data->>'duration')::int),
       coach_id=host,session_type_id=(c.data->>'service_id')::uuid,cage_number=c.data->>'cage' WHERE id=a.booking_id;
   ELSE RAISE EXCEPTION 'Unknown appointment action'; END IF;
   ident:=a.id;
   INSERT INTO crm_lead_receipts VALUES(a.id,(p_cmd->>'key')::uuid,p_cmd,crm_lead_summary(a.id));
 END IF;
 RETURN crm_lead_summary(ident);
END; $_$;


ALTER FUNCTION "public"."crm_lead_execute_reservation"("p_slug" "text", "p_cmd" "jsonb", "p_hash" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_lead_summary"("p_id" "uuid") RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
 SELECT jsonb_build_object('id',a.id,'starts_at',b.scheduled_start,'status',b.status,
   'duration',round(extract(epoch FROM b.scheduled_end-b.scheduled_start)/60)::int,
   'calendar_name',a.calendar_snapshot->>'name','location',l.name,'host',h.first_name||' '||h.last_name)
 FROM crm_lead_appointments a JOIN bookings b ON b.id=a.booking_id JOIN crm_lead_calendars c ON c.id=a.calendar_id
 JOIN locations l ON l.id=c.location_id JOIN coaches h ON h.id=b.coach_id WHERE a.id=p_id;
$$;


ALTER FUNCTION "public"."crm_lead_summary"("p_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."crm_lead_summary"("p_id" "uuid") IS 'Management duration is taken from the persisted appointment';



CREATE OR REPLACE FUNCTION "public"."crm_message_status"("p_location" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE l crm_locations%ROWTYPE; result jsonb;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT FOUND OR NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 SELECT COALESCE(jsonb_agg(row_to_json(v) ORDER BY v.created_at),'[]') INTO result FROM
 (SELECT id,thread_id,purpose,body,status,reason,scheduled_at,created_at,attempted_at
  FROM crm_outbox WHERE location_id=p_location ORDER BY created_at DESC LIMIT 150) v;
 RETURN jsonb_build_object('messages',result,'contacts',(
  SELECT COALESCE(jsonb_agg(jsonb_build_object('thread_id',t.id,
   'adult_entity_id',crm_suite_entity(p_location,'adult',t.id))),'[]')
  FROM crm_threads t WHERE t.location_id=p_location));
END; $$;


ALTER FUNCTION "public"."crm_message_status"("p_location" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_messaging_control"("p_tenant" "uuid", "p_actor" "uuid", "p_role" "text", "p_location" "uuid", "p_channel" "text", "p_action" "text", "p_args" "jsonb" DEFAULT '{}'::"jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $_$
DECLARE c crm_messaging_channels%ROWTYPE; t crm_threads%ROWTYPE; a crm_messaging_attempts%ROWTYPE;
 g text; policy jsonb; r jsonb; tid uuid; endpoint text; k uuid; reason text; existing crm_messaging_actions%ROWTYPE;
BEGIN
 IF p_role NOT IN ('owner','admin','coach') OR p_channel NOT IN ('sms','email') THEN RAISE EXCEPTION 'Staff permission required'; END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',p_actor,'tenant_id',p_tenant,'app_role',p_role,'role','authenticated')::text,true);
 IF NOT EXISTS(SELECT 1 FROM crm_locations WHERE location_id=p_location AND tenant_id=p_tenant)
  OR NOT COALESCE(crm_can_access(p_tenant,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 IF p_action NOT IN ('read','prepare','begin','finish','email_consent') AND NOT COALESCE(crm_suite_manager(p_location),false)
  THEN RAISE EXCEPTION 'Connection manager permission required'; END IF;
 -- Same location lock serializes contact limits across both channels.
 PERFORM pg_advisory_xact_lock(hashtextextended('crm-messaging:'||p_location,0));
 SELECT * INTO c FROM crm_messaging_channels WHERE location_id=p_location AND channel=p_channel FOR UPDATE;
 g:=crm_messaging_generation(p_location,p_channel);
 IF p_action='read' THEN
  RETURN jsonb_build_object('mode',COALESCE(c.mode,'off'),'resume_mode',c.resume_mode,'revision',COALESCE(c.revision,0),'sender',c.sender,
   'expires_at',c.expires_at,'policy',c.policy,'connection_current',g IS NOT NULL AND g=c.generation,
   'recipients',COALESCE((SELECT jsonb_agg(jsonb_build_object('endpoint',r.endpoint,'thread_id',r.thread_id,'thread_revision',(tr.data->>'revision')::int))
    FROM crm_messaging_test_recipients r JOIN crm_threads tr ON tr.id=r.thread_id AND tr.location_id=r.location_id
    WHERE r.location_id=p_location AND r.channel=p_channel),'[]'::jsonb),
   'conversation',CASE WHEN p_args ? 'thread_id' THEN (SELECT jsonb_build_object('id',id,'revision',(data->>'revision')::int,
    'email',data->>'email','email_consent',COALESCE((data->>'email_consent')::boolean,false),'timezone',data->>'recipient_timezone',
    'contact_kind',data->>'contact_kind','identity_reviewed',crm_reply_identity_allowed(data))
    FROM crm_threads WHERE id=(p_args->>'thread_id')::uuid AND location_id=p_location AND tenant_id=p_tenant) ELSE NULL END,
   'messages',CASE WHEN p_args ? 'thread_id' THEN COALESCE((SELECT jsonb_agg(x) FROM (SELECT id,body,subject,status,created_at,
    CASE WHEN status='received' THEN 'inbound' ELSE 'outbound' END direction FROM crm_messaging_attempts
    WHERE location_id=p_location AND channel=p_channel AND thread_id=(p_args->>'thread_id')::uuid ORDER BY created_at DESC LIMIT 40)x),'[]') ELSE '[]'::jsonb END,
   'attempts',COALESCE((SELECT jsonb_agg(x) FROM (SELECT id,status,thread_id,mode,created_at FROM crm_messaging_attempts
    WHERE location_id=p_location AND channel=p_channel ORDER BY created_at DESC LIMIT 20)x),'[]'::jsonb),
   'test_passed',EXISTS(SELECT 1 FROM crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND generation=g
    AND sender=c.sender AND created_at>=c.evidence_after AND created_at>now()-interval '24 hours' AND mode='test' AND status=CASE WHEN p_channel='sms' THEN 'delivered' ELSE 'accepted' END)
    AND EXISTS(SELECT 1 FROM crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND generation=g
     AND sender=c.sender AND created_at>=c.evidence_after AND created_at>now()-interval '24 hours' AND mode='test' AND status='received')
    AND NOT EXISTS(SELECT 1 FROM crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND generation=g
     AND created_at>=c.evidence_after AND attempted_at IS NOT NULL AND mode='test' AND status IN ('failed','unknown','attempting')));
 END IF;
 k:=(p_args->>'key')::uuid;
 IF p_action='email_consent' THEN
  SELECT * INTO t FROM crm_threads WHERE id=(p_args->>'thread_id')::uuid AND location_id=p_location AND tenant_id=p_tenant FOR UPDATE;
  IF p_channel<>'email' OR t.id IS NULL OR NOT crm_reply_identity_allowed(t.data) OR t.data->>'contact_kind'='staff_test'
   OR NULLIF(t.data->>'hold','') IS NOT NULL OR p_args->>'confirm_consent' IS DISTINCT FROM 'true'
   OR length(trim(p_args->>'reason')) NOT BETWEEN 1 AND 500 OR NOT (p_args ? 'reason')
   OR p_args->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
   OR NOT (p_args ? 'email') THEN RAISE EXCEPTION 'Reviewed contact and documented email consent required'; END IF;
  IF NULLIF(t.data->>'email','') IS NOT NULL AND t.data->>'email' IS DISTINCT FROM lower(p_args->>'email') THEN RAISE EXCEPTION 'Review changed recipient email in contact details first'; END IF;
  UPDATE crm_threads SET data=data||jsonb_build_object('email',lower(p_args->>'email'),'email_consent',true,
   'email_consent_address',lower(p_args->>'email'),'revision',(data->>'revision')::int+1,
   'events',COALESCE(data->'events','[]')||crm_event('permission','staff',p_args->>'reason','email consent recorded',false))
   WHERE id=t.id;
  RETURN '{"recorded":true}'::jsonb;
 ELSIF p_action IN ('test','activate','resume','pause','off') THEN
  SELECT * INTO existing FROM crm_messaging_actions WHERE location_id=p_location AND channel=p_channel AND id=k;
  IF FOUND THEN
   IF existing.actor_id<>p_actor OR existing.fingerprint<>md5(p_args::text) OR existing.action<>p_action THEN RAISE EXCEPTION 'Action identity reused'; END IF;
   RETURN '{"replayed":true}'::jsonb;
  END IF;
  IF COALESCE(c.revision,0) IS DISTINCT FROM (p_args->>'revision')::integer THEN RAISE EXCEPTION 'Channel changed; refresh'; END IF;
  IF p_action IN ('test','activate','resume') AND (g IS NULL OR p_args->>'generation' IS DISTINCT FROM g)
   THEN RAISE EXCEPTION 'Connection readiness changed'; END IF;
  IF p_action='test' THEN
   IF p_args->>'confirm_charges' IS DISTINCT FROM 'true' OR p_args->>'confirm_consent' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Approve real messages, charges and staff consent'; END IF;
   policy:=p_args->'policy';
   IF jsonb_typeof(policy) IS DISTINCT FROM 'object'
    OR (policy->>'start_hour')::int NOT BETWEEN 0 AND 23 OR (policy->>'end_hour')::int NOT BETWEEN 1 AND 24
    OR (policy->>'end_hour')::int<=(policy->>'start_hour')::int OR (policy->>'daily_cap')::int NOT BETWEEN 1 AND 5
    OR NOT COALESCE(policy ?& ARRAY['start_hour','end_hour','daily_cap'],false) THEN RAISE EXCEPTION 'Invalid bounded contact policy'; END IF;
   IF jsonb_typeof(p_args->'recipients')<>'array' OR jsonb_array_length(p_args->'recipients') NOT BETWEEN 1 AND 3
    OR NOT (p_args ? 'recipients') THEN RAISE EXCEPTION 'Approve one to three staff recipients'; END IF;
   IF EXISTS(SELECT 1 FROM crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND status IN ('attempting','unknown'))
    THEN RAISE EXCEPTION 'Reconcile uncertain attempts before changing test scope'; END IF;
   INSERT INTO crm_messaging_channels(location_id,tenant_id,channel,mode,generation,revision,expires_at,policy,sender,callback_url,number_sid)
    VALUES(p_location,p_tenant,p_channel,'test',g,COALESCE(c.revision,0)+1,now()+interval '1 hour',policy,p_args->>'sender',p_args->>'callback_url',p_args->>'number_sid')
    ON CONFLICT(location_id,channel) DO UPDATE SET mode='test',generation=g,revision=EXCLUDED.revision,
     expires_at=EXCLUDED.expires_at,enabled_after=now(),evidence_after=now(),policy=EXCLUDED.policy,sender=EXCLUDED.sender,callback_url=EXCLUDED.callback_url,number_sid=EXCLUDED.number_sid,updated_at=now();
   DELETE FROM crm_messaging_test_recipients WHERE location_id=p_location AND channel=p_channel;
   FOR r IN SELECT * FROM jsonb_array_elements(p_args->'recipients') LOOP
    endpoint:=lower(r->>'endpoint');
    IF endpoint IS NULL OR NULLIF(trim(r->>'name'),'') IS NULL OR length(r->>'name') NOT BETWEEN 1 AND 100 OR
     (p_channel='sms' AND endpoint !~ '^\+[1-9][0-9]{7,14}$') OR
     (p_channel='email' AND endpoint !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
     OR NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=r->>'timezone')
     THEN RAISE EXCEPTION 'Staff recipient details invalid'; END IF;
    IF endpoint=p_args->>'sender' THEN RAISE EXCEPTION 'Test recipient must differ from sender'; END IF;
    SELECT * INTO t FROM crm_threads WHERE location_id=p_location AND phone=CASE WHEN p_channel='sms' THEN endpoint ELSE 'email:'||endpoint END;
    IF t.id IS NOT NULL AND t.data->>'contact_kind' IS DISTINCT FROM 'staff_test' THEN RAISE EXCEPTION 'Use a staff-only endpoint, not an existing customer contact'; END IF;
    tid:=COALESCE(t.id,gen_random_uuid());
    INSERT INTO crm_threads(id,tenant_id,location_id,phone,data)
     VALUES(tid,p_tenant,p_location,CASE WHEN p_channel='sms' THEN endpoint ELSE 'email:'||endpoint END,jsonb_build_object(
      'parent','Test · '||(r->>'name'),'athlete','','age',0,'stage','new','revision',1,'hold',NULL,'consent',false,
      'verified',false,'contact_reviewed',false,'contact_kind','staff_test','recipient_timezone',r->>'timezone',
      'email',CASE WHEN p_channel='email' THEN endpoint END,'sms_draft','','note_draft','','events','[]'::jsonb,
      'offered','[]'::jsonb,'nurture',jsonb_build_object('status','stopped','reason','Staff test contact','version',1)))
     ON CONFLICT(id) DO NOTHING;
    INSERT INTO crm_messaging_test_recipients(location_id,channel,thread_id,endpoint,generation,timezone,approved_by)
     VALUES(p_location,p_channel,tid,endpoint,g,r->>'timezone',p_actor);
   END LOOP;
  ELSIF p_action IN ('activate','resume') THEN
   IF c.generation IS DISTINCT FROM g OR (p_action='resume' AND c.mode<>'paused') THEN RAISE EXCEPTION 'Repeat testing for current connection'; END IF;
   IF p_action='resume' AND c.resume_mode IS DISTINCT FROM 'live' THEN RAISE EXCEPTION 'Turn off paused testing and start a fresh bounded test'; END IF;
   IF p_args->>'confirm_live' IS DISTINCT FROM 'true' OR p_args->>'confirm_consent' IS DISTINCT FROM 'true' OR p_args->>'confirm_restrictions' IS DISTINCT FROM 'true'
    THEN RAISE EXCEPTION 'Review sender, consent, contact policy and provider restrictions'; END IF;
   IF NOT EXISTS(SELECT 1 FROM crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND generation=g
     AND sender=c.sender AND created_at>=c.evidence_after AND created_at>now()-interval '24 hours' AND mode='test' AND status=CASE WHEN p_channel='sms' THEN 'delivered' ELSE 'accepted' END)
    OR NOT EXISTS(SELECT 1 FROM crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND generation=g
     AND sender=c.sender AND created_at>=c.evidence_after AND created_at>now()-interval '24 hours' AND mode='test' AND status='received')
    OR EXISTS(SELECT 1 FROM crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND generation=g
     AND created_at>=c.evidence_after AND attempted_at IS NOT NULL AND mode='test' AND status IN ('failed','unknown','attempting'))
    THEN RAISE EXCEPTION 'Current provider test and reply evidence required'; END IF;
   UPDATE crm_messaging_channels SET mode='live',resume_mode=NULL,enabled_after=now(),expires_at=NULL,
    revision=revision+1,updated_at=now() WHERE location_id=p_location AND channel=p_channel;
  ELSIF p_action IN ('pause','off') THEN
   UPDATE crm_messaging_channels SET mode=CASE WHEN p_action='pause' THEN 'paused' ELSE 'off' END,
    resume_mode=CASE WHEN mode IN ('test','live') THEN mode ELSE resume_mode END,revision=revision+1,updated_at=now()
    WHERE location_id=p_location AND channel=p_channel;
  END IF;
  -- No transitions release queues, promote test contacts or enable workflows.
  UPDATE crm_messaging_attempts SET status='failed' WHERE location_id=p_location AND channel=p_channel AND status='queued';
  INSERT INTO crm_messaging_actions VALUES(k,p_location,p_channel,p_actor,p_action,md5(p_args::text),now());
  RETURN '{"saved":true}'::jsonb;
 ELSIF p_action='prepare' THEN
  SELECT * INTO a FROM crm_messaging_attempts WHERE id=k;
  IF FOUND THEN
   IF a.location_id<>p_location OR a.channel<>p_channel OR a.actor_id<>p_actor OR a.fingerprint<>p_args->>'fingerprint'
    THEN RAISE EXCEPTION 'Send identity reused'; END IF;
   RETURN to_jsonb(a);
  END IF;
  tid:=(p_args->>'thread_id')::uuid;
  SELECT * INTO t FROM crm_threads WHERE id=tid AND location_id=p_location AND tenant_id=p_tenant;
  endpoint:=CASE WHEN p_channel='sms' THEN t.phone ELSE lower(t.data->>'email') END;
  reason:=crm_messaging_policy_reason(p_location,p_channel,tid,endpoint);
  IF reason IS NOT NULL THEN RAISE EXCEPTION '%',reason; END IF;
  IF (t.data->>'revision')::int IS DISTINCT FROM (p_args->>'thread_revision')::int THEN RAISE EXCEPTION 'Conversation changed'; END IF;
  IF p_args->>'text' IS NULL OR length(trim(p_args->>'text')) NOT BETWEEN 1 AND (CASE WHEN p_channel='sms' THEN 1600 ELSE 4000 END) THEN RAISE EXCEPTION 'Message length invalid'; END IF;
  INSERT INTO crm_messaging_attempts(id,tenant_id,location_id,channel,generation,lifecycle_revision,thread_id,actor_id,mode,endpoint,fingerprint,body,subject,rfc_message_id,sender,callback_url,status)
   VALUES(k,p_tenant,p_location,p_channel,c.generation,c.revision,tid,p_actor,c.mode,endpoint,p_args->>'fingerprint',
    p_args->>'text',left(p_args->>'subject',200),p_args->>'rfc_message_id',c.sender,c.callback_url,'queued') RETURNING * INTO a;
  RETURN to_jsonb(a);
 ELSIF p_action='begin' THEN
  SELECT * INTO a FROM crm_messaging_attempts WHERE id=k AND location_id=p_location AND channel=p_channel AND actor_id=p_actor FOR UPDATE;
  IF a.id IS NULL OR a.status<>'queued' OR a.lifecycle_revision<>c.revision OR a.generation IS DISTINCT FROM g
   OR a.created_at<c.enabled_after THEN RAISE EXCEPTION 'Send requires fresh review'; END IF;
  reason:=crm_messaging_policy_reason(p_location,p_channel,a.thread_id,a.endpoint);
  IF reason IS NOT NULL THEN RAISE EXCEPTION '%',reason; END IF;
  UPDATE crm_messaging_attempts SET status='attempting',attempted_at=now() WHERE id=k RETURNING * INTO a;
  UPDATE crm_threads SET data=data||jsonb_build_object('sms_draft','','revision',(data->>'revision')::int+1,
   'events',COALESCE(data->'events','[]')||(crm_event(p_channel||' outbound','staff',a.body,'attempting; not delivered',false)||jsonb_build_object('attempt_id',a.id)))
   WHERE id=a.thread_id AND location_id=p_location;
  RETURN to_jsonb(a)||jsonb_build_object('sender',c.sender,'callback_url',c.callback_url,'number_sid',c.number_sid);
 ELSIF p_action='finish' THEN
  SELECT * INTO a FROM crm_messaging_attempts WHERE id=k AND location_id=p_location AND channel=p_channel FOR UPDATE;
  IF a.actor_id IS DISTINCT FROM p_actor AND NOT COALESCE(crm_suite_manager(p_location),false) THEN RAISE EXCEPTION 'Channel manager reconciliation required'; END IF;
  IF a.id IS NULL OR a.status NOT IN ('attempting','unknown') THEN RETURN '{"preserved":true}'::jsonb; END IF;
  IF p_args->>'status' NOT IN ('accepted','failed','unknown') THEN RAISE EXCEPTION 'Invalid provider result'; END IF;
  UPDATE crm_messaging_attempts SET status=p_args->>'status',provider_id=p_args->>'provider_id',provider_thread=p_args->>'provider_thread' WHERE id=k;
  UPDATE crm_threads SET data=data||jsonb_build_object('events',COALESCE(data->'events','[]')||
   crm_event(p_channel||' result','provider','Message status',p_args->>'status',false)) WHERE id=a.thread_id AND location_id=p_location;
  RETURN '{"recorded":true}'::jsonb;
 END IF;
 RAISE EXCEPTION 'Unsupported channel action';
END; $_$;


ALTER FUNCTION "public"."crm_messaging_control"("p_tenant" "uuid", "p_actor" "uuid", "p_role" "text", "p_location" "uuid", "p_channel" "text", "p_action" "text", "p_args" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_messaging_generation"("p_location" "uuid", "p_channel" "text") RETURNS "text"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE g text;
BEGIN
 IF p_channel='sms' THEN
  SELECT COALESCE(info->>'generation',revision::text) INTO g FROM crm_channel_connections
   WHERE location_id=p_location AND info->>'state' IN ('authorized','routed') AND encrypted_credential IS NOT NULL;
 ELSIF p_channel='email' THEN
  SELECT epoch::text INTO g FROM crm_google_mailboxes WHERE location_id=p_location
   AND info->>'state'='connected' AND encrypted_grant IS NOT NULL;
 END IF;
 RETURN g;
END; $$;


ALTER FUNCTION "public"."crm_messaging_generation"("p_location" "uuid", "p_channel" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_messaging_old_queue_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.purpose IS DISTINCT FROM 'call' AND NEW.attempted_at IS NOT NULL
  AND (TG_OP='INSERT' OR OLD.attempted_at IS NULL)
  THEN RAISE EXCEPTION 'Fresh intentional message review required in Conversations'; END IF;
 RETURN NEW;
END; $$;


ALTER FUNCTION "public"."crm_messaging_old_queue_guard"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_messaging_policy_reason"("p_location" "uuid", "p_channel" "text", "p_thread" "uuid", "p_endpoint" "text") RETURNS "text"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE c crm_messaging_channels%ROWTYPE; t crm_threads%ROWTYPE; tz text; h integer; attempts integer; cap integer;
BEGIN
 SELECT * INTO c FROM crm_messaging_channels WHERE location_id=p_location AND channel=p_channel;
 SELECT * INTO t FROM crm_threads WHERE location_id=p_location AND id=p_thread AND tenant_id=c.tenant_id;
 IF c.mode NOT IN ('test','live') OR c.mode IS NULL THEN RETURN 'Messaging is off or paused'; END IF;
 IF c.generation IS DISTINCT FROM crm_messaging_generation(p_location,p_channel) THEN RETURN 'Connection changed; repeat testing'; END IF;
 IF EXISTS(SELECT 1 FROM crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND status IN ('attempting','unknown'))
  THEN RETURN 'Reconcile uncertain sends before sending another message'; END IF;
 IF c.mode='test' AND (c.expires_at IS NULL OR c.expires_at<=now()) THEN RETURN 'Testing expired'; END IF;
 IF t.id IS NULL OR NULLIF(t.data->>'hold','') IS NOT NULL THEN RETURN 'Contact is suppressed or unresolved'; END IF;
 IF p_channel='sms' AND t.phone IS DISTINCT FROM p_endpoint THEN RETURN 'Recipient identity changed'; END IF;
 IF p_channel='email' AND lower(t.data->>'email') IS DISTINCT FROM p_endpoint THEN RETURN 'Recipient email identity changed'; END IF;
 IF c.mode='test' THEN
  SELECT timezone INTO tz FROM crm_messaging_test_recipients WHERE location_id=p_location AND channel=p_channel
   AND generation=c.generation AND thread_id=p_thread AND endpoint=p_endpoint;
  IF tz IS NULL THEN RETURN 'Only explicitly approved staff test recipients are allowed'; END IF;
 ELSE
  IF t.data->>'contact_kind'='staff_test' THEN RETURN 'Staff test messages cannot be promoted to live'; END IF;
  IF NOT crm_reply_identity_allowed(t.data) THEN RETURN 'Review recipient identity before sending'; END IF;
  IF NOT COALESCE((t.data->>CASE WHEN p_channel='sms' THEN 'consent' ELSE 'email_consent' END)::boolean,false)
   THEN RETURN 'Recorded channel consent is required'; END IF;
  IF p_channel='email' AND t.data->>'email_consent_address' IS DISTINCT FROM p_endpoint THEN RETURN 'Email consent must match the current address'; END IF;
  tz:=t.data->>'recipient_timezone';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=tz) THEN RETURN 'Recipient timezone is unresolved'; END IF;
 h:=extract(hour FROM now() AT TIME ZONE tz);
 IF h<(c.policy->>'start_hour')::int OR h>=(c.policy->>'end_hour')::int THEN RETURN 'Outside recipient contact hours'; END IF;
 SELECT extract(hour FROM now() AT TIME ZONE timezone) INTO h FROM crm_locations WHERE location_id=p_location;
 IF h<(c.policy->>'start_hour')::int OR h>=(c.policy->>'end_hour')::int THEN RETURN 'Outside facility contact hours'; END IF;
 cap:=CASE WHEN c.mode='test' THEN LEAST(5,(c.policy->>'daily_cap')::int) ELSE (c.policy->>'daily_cap')::int END;
 SELECT count(*) INTO attempts FROM crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel
  AND attempted_at IS NOT NULL AND created_at>now()-interval '24 hours';
 IF attempts>=cap THEN RETURN 'Location channel daily limit reached'; END IF;
 -- Preserve the normal shared-contact budget across legacy SMS/email and these sends.
 SELECT count(*)+crm_contact_attempt_count(p_location,p_thread,t.phone,CASE WHEN p_channel='email' THEN p_endpoint END)
  INTO attempts FROM crm_messaging_attempts WHERE location_id=p_location AND thread_id=p_thread
  AND attempted_at IS NOT NULL AND created_at>now()-interval '24 hours';
 IF attempts>=cap THEN RETURN 'Shared contact limit reached'; END IF;
 RETURN NULL;
END; $$;


ALTER FUNCTION "public"."crm_messaging_policy_reason"("p_location" "uuid", "p_channel" "text", "p_thread" "uuid", "p_endpoint" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_messaging_receive"("p_location" "uuid", "p_channel" "text", "p_attempt" "uuid", "p_provider_id" "text", "p_endpoint" "text", "p_body" "text", "p_status" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE a crm_messaging_attempts%ROWTYPE; c crm_messaging_channels%ROWTYPE; tid uuid; eid uuid;
BEGIN
 IF p_channel NOT IN ('sms','email') OR length(p_provider_id) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Invalid evidence'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('crm-messaging:'||p_location,0));
 SELECT * INTO c FROM crm_messaging_channels WHERE location_id=p_location AND channel=p_channel;
 IF p_status IN ('accepted','delivered','failed') THEN
  SELECT * INTO a FROM crm_messaging_attempts WHERE id=p_attempt AND location_id=p_location AND channel=p_channel FOR UPDATE;
  IF a.id IS NULL OR (a.provider_id IS NOT NULL AND a.provider_id<>p_provider_id)
   OR a.endpoint IS DISTINCT FROM p_endpoint OR a.status='queued' THEN RAISE EXCEPTION 'Receipt scope mismatch'; END IF;
  INSERT INTO crm_messaging_receipts VALUES(p_location,p_channel,p_provider_id,p_status,now()) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN '{"duplicate":true}'; END IF;
  -- A delayed accepted event cannot overwrite delivered/failed evidence.
  UPDATE crm_messaging_attempts SET provider_id=p_provider_id,
   status=CASE WHEN status IN ('delivered','failed') THEN status ELSE p_status END WHERE id=a.id;
  UPDATE crm_threads SET data=data||jsonb_build_object('events',COALESCE(data->'events','[]')||
    (crm_event(p_channel||' result','provider','Provider status',p_status,false)||jsonb_build_object('attempt_id',a.id))) WHERE id=a.thread_id AND location_id=p_location;
 ELSE
  IF p_status<>'received' OR length(p_body) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'Invalid inbound message'; END IF;
  IF p_channel='email' THEN
   SELECT * INTO a FROM crm_messaging_attempts WHERE id=p_attempt AND location_id=p_location AND channel=p_channel;
   IF EXISTS(SELECT 1 FROM crm_messaging_attempts WHERE tenant_id=c.tenant_id AND location_id=p_location
     AND channel='email' AND provider_id=p_provider_id AND status<>'received') THEN
    RAISE EXCEPTION 'An outbound message is not a received reply'; END IF;
   IF c.mode NOT IN ('test','live') OR c.generation IS DISTINCT FROM crm_messaging_generation(p_location,p_channel)
    OR (c.mode='test' AND (c.expires_at IS NULL OR c.expires_at<=now())) OR a.generation<>c.generation OR a.created_at<c.enabled_after
    OR a.endpoint IS DISTINCT FROM p_endpoint THEN RAISE EXCEPTION 'Mailbox polling is off or reply scope changed'; END IF;
  ELSE
   SELECT * INTO a FROM crm_messaging_attempts WHERE location_id=p_location AND channel=p_channel AND endpoint=p_endpoint
    AND status NOT IN ('queued','received') ORDER BY created_at DESC LIMIT 1;
  END IF;
  IF a.id IS NULL THEN RETURN '{"ignored":true}'; END IF;
  INSERT INTO crm_messaging_receipts VALUES(p_location,p_channel,p_provider_id,'received',now()) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN '{"duplicate":true}'; END IF;
  IF p_channel='sms' AND upper(trim(p_body)) IN ('STOP','STOPALL','UNSUBSCRIBE','CANCEL','END','QUIT') THEN
   UPDATE crm_threads SET data=data||'{"hold":"STOP","consent":false,"email_consent":false}'
    WHERE location_id=p_location AND phone=p_endpoint;
  END IF;
  eid:=gen_random_uuid();
  INSERT INTO crm_messaging_attempts(id,tenant_id,location_id,channel,generation,lifecycle_revision,thread_id,actor_id,mode,endpoint,
   fingerprint,body,sender,provider_id,status)
   VALUES(eid,a.tenant_id,p_location,p_channel,a.generation,a.lifecycle_revision,a.thread_id,a.actor_id,a.mode,p_endpoint,
    md5(p_provider_id),p_body,a.sender,p_provider_id,'received');
  UPDATE crm_threads SET data=data||jsonb_build_object('revision',(data->>'revision')::int+1,
    'events',COALESCE(data->'events','[]')||(crm_event(p_channel||' inbound','contact',p_body,'received',false)||jsonb_build_object('attempt_id',eid)))
   WHERE id=a.thread_id AND location_id=p_location;
 END IF;
 RETURN '{"recorded":true}'::jsonb;
END; $$;


ALTER FUNCTION "public"."crm_messaging_receive"("p_location" "uuid", "p_channel" "text", "p_attempt" "uuid", "p_provider_id" "text", "p_endpoint" "text", "p_body" "text", "p_status" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_normal_mailbox"("p_tenant" "uuid", "p_actor" "uuid", "p_role" "text", "p_location" "uuid", "p_operation" "text", "p_args" "jsonb" DEFAULT '{}'::"jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE m crm_google_mailboxes%ROWTYPE; n crm_google_oauth_states%ROWTYPE;
 lease uuid; expected integer; changed integer;
BEGIN
 IF p_role NOT IN ('owner','admin','coach') THEN RAISE EXCEPTION 'Staff sign-in required'; END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',p_actor,'tenant_id',p_tenant,'app_role',p_role,'role','authenticated')::text,true);
 IF NOT EXISTS(SELECT 1 FROM crm_locations WHERE location_id=p_location AND tenant_id=p_tenant)
   OR NOT COALESCE(crm_can_access(p_tenant,p_location),false)
   OR (p_operation NOT IN ('grant_lock','grant_refresh','grant_release','grant_invalid','grant_renew') AND NOT COALESCE(crm_suite_manager(p_location),false))
 THEN RAISE EXCEPTION 'Connection manager permission required'; END IF;
 -- Serialize all normal mailbox mutations including OAuth reservation/consume.
 PERFORM pg_advisory_xact_lock(hashtextextended('crm-normal-mailbox:'||p_location,0));
 SELECT * INTO m FROM crm_google_mailboxes WHERE location_id=p_location AND tenant_id=p_tenant FOR UPDATE;
 IF p_operation='read' THEN RETURN CASE WHEN m.location_id IS NULL THEN NULL ELSE to_jsonb(m) END; END IF;
 IF p_operation='grant_lock' THEN
  IF (m.info->>'state' IS DISTINCT FROM 'connected' AND NOT (COALESCE(p_args->>'reconcile'='true',false) AND m.info->>'state' IN ('disconnected','authorization_required')))
   OR m.encrypted_grant IS NULL OR m.busy_until>now()
   THEN RAISE EXCEPTION 'Mailbox disconnected or busy'; END IF;
  UPDATE crm_google_mailboxes SET lease_id=(p_args->>'lease')::uuid,busy_until=now()+interval '120 seconds' WHERE location_id=p_location;
  RETURN to_jsonb(m);
 ELSIF p_operation IN ('grant_refresh','grant_release','grant_invalid','grant_renew') THEN
  IF m.lease_id IS DISTINCT FROM (p_args->>'lease')::uuid OR m.busy_until<=now()
   OR (m.info->>'state' IS DISTINCT FROM 'connected' AND NOT (COALESCE(p_args->>'reconcile'='true',false) AND m.info->>'state' IN ('disconnected','authorization_required')))
   THEN RAISE EXCEPTION 'Mailbox operation changed'; END IF;
  IF p_operation='grant_renew' THEN
   UPDATE crm_google_mailboxes SET busy_until=now()+interval '120 seconds' WHERE location_id=p_location;
  ELSIF p_operation='grant_refresh' THEN
   UPDATE crm_google_mailboxes SET encrypted_grant=p_args->>'encrypted_grant' WHERE location_id=p_location;
  ELSIF p_operation='grant_invalid' THEN
   UPDATE crm_google_mailboxes SET info=CASE WHEN info->>'state'='disconnected' THEN info ELSE info||'{"state":"authorization_required"}' END,
    busy_until=NULL,lease_id=NULL WHERE location_id=p_location;
  ELSE UPDATE crm_google_mailboxes SET busy_until=NULL,lease_id=NULL WHERE location_id=p_location;
  END IF;
  RETURN 'true'::jsonb;
 END IF;
 IF p_operation='begin' THEN
  expected:=(p_args->>'revision')::integer;
  IF expected IS DISTINCT FROM COALESCE(m.revision,0) OR m.busy_until>now()
   THEN RAISE EXCEPTION 'Mailbox changed or busy'; END IF;
  IF EXISTS(SELECT 1 FROM crm_google_send_attempts WHERE location_id=p_location AND status IN ('attempting','unknown'))
   THEN RAISE EXCEPTION 'Reconcile uncertain sends before reconnect'; END IF;
  IF to_regclass('public.crm_messaging_attempts') IS NOT NULL THEN
   IF EXISTS(SELECT 1 FROM crm_messaging_attempts WHERE location_id=p_location AND channel='email' AND status IN ('attempting','unknown'))
    AND (NULLIF(m.info->>'mailbox','') IS NULL OR p_args#>>'{info,mailbox}' IS DISTINCT FROM m.info->>'mailbox')
    THEN RAISE EXCEPTION 'Reconnect the same mailbox to reconcile uncertain sends before changing accounts'; END IF;
   -- Fresh consent to the independently verified SAME mailbox can recover a
   -- revoked/lost grant for reconciliation. A new epoch invalidates the old
   -- sending scope; this never retries or promotes an uncertain attempt.
  END IF;
  DELETE FROM crm_google_oauth_states WHERE location_id=p_location OR expires_at<now();
  INSERT INTO crm_google_mailboxes(location_id,tenant_id,revision,epoch,info,encrypted_grant)
   VALUES(p_location,p_tenant,expected+1,(p_args->>'epoch')::uuid,p_args->'info',NULL)
   ON CONFLICT(location_id) DO UPDATE SET revision=expected+1,epoch=EXCLUDED.epoch,info=EXCLUDED.info,
    encrypted_grant=NULL,updated_at=now();
  INSERT INTO crm_google_oauth_states(id,location_id,tenant_id,actor_id,session_hash,encrypted_verifier,redirect_uri,revision,correlation_id)
   VALUES(p_args->>'state_hash',p_location,p_tenant,p_actor,p_args->>'session_hash',p_args->>'encrypted_verifier',
    p_args->>'redirect_uri',expected+1,(p_args->>'reference')::uuid);
  RETURN to_jsonb(expected+1);
 ELSIF p_operation='consume' THEN
  DELETE FROM crm_google_oauth_states WHERE id=p_args->>'state_hash' AND location_id=p_location AND tenant_id=p_tenant
   AND actor_id=p_actor AND session_hash=p_args->>'session_hash' AND expires_at>now()
   AND redirect_uri=p_args->>'redirect_uri' AND revision=m.revision RETURNING * INTO n;
  IF n.id IS NULL OR m.info->>'state'<>'authorizing' OR m.busy_until>now()
   THEN RAISE EXCEPTION 'Authorization expired or replaced'; END IF;
  lease:=(p_args->>'lease')::uuid;
  UPDATE crm_google_mailboxes SET lease_id=lease,busy_until=now()+interval '120 seconds' WHERE location_id=p_location;
  RETURN to_jsonb(n)||jsonb_build_object('epoch',m.epoch,'mailbox',m.info->>'mailbox');
 ELSIF p_operation IN ('complete','failed') THEN
  IF m.lease_id IS DISTINCT FROM (p_args->>'lease')::uuid OR m.busy_until<=now()
    OR m.revision IS DISTINCT FROM (p_args->>'revision')::integer
    OR m.info->>'state'<>'authorizing' THEN RAISE EXCEPTION 'Mailbox authorization changed'; END IF;
  UPDATE crm_google_mailboxes SET
   encrypted_grant=CASE WHEN p_operation='complete' THEN p_args->>'encrypted_grant' ELSE NULL END,
   info=info||jsonb_build_object('state',CASE WHEN p_operation='complete' THEN 'connected' ELSE 'authorization_required' END,
    'error',p_args->>'error','checked_at',CASE WHEN p_operation='complete' THEN now() ELSE NULL END),
   busy_until=NULL,lease_id=NULL,updated_at=now() WHERE location_id=p_location;
  RETURN 'true'::jsonb;
 ELSIF p_operation='disconnect' THEN
  IF m.location_id IS NULL OR m.revision IS DISTINCT FROM (p_args->>'revision')::integer
   THEN RAISE EXCEPTION 'Mailbox changed'; END IF;
  IF m.busy_until>now() THEN RAISE EXCEPTION 'Another mailbox operation is busy'; END IF;
  lease:=(p_args->>'lease')::uuid;
  UPDATE crm_google_mailboxes SET revision=revision+1,
   info=info||'{"state":"disconnected"}',lease_id=lease,busy_until=now()+interval '120 seconds',updated_at=now()
   WHERE location_id=p_location;
  DELETE FROM crm_google_oauth_states WHERE location_id=p_location;
  -- Keep the grant encrypted for explicit revoke/reconciliation, never for sync.
  RETURN to_jsonb(m);
 ELSIF p_operation='finish_disconnect' THEN
  IF m.lease_id IS DISTINCT FROM (p_args->>'lease')::uuid OR m.busy_until<=now()
   THEN RAISE EXCEPTION 'Mailbox operation changed'; END IF;
  UPDATE crm_google_mailboxes SET encrypted_grant=CASE WHEN p_args->>'revoked'='true' THEN NULL ELSE encrypted_grant END,
   info=info||jsonb_build_object('revocation_confirmed',p_args->>'revoked'='true'),
   lease_id=NULL,busy_until=NULL WHERE location_id=p_location;
  RETURN 'true'::jsonb;
 END IF;
 RAISE EXCEPTION 'Unsupported mailbox operation';
END; $$;


ALTER FUNCTION "public"."crm_normal_mailbox"("p_tenant" "uuid", "p_actor" "uuid", "p_role" "text", "p_location" "uuid", "p_operation" "text", "p_args" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_pilot_begin"("p_attempt" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
<<pilot_begin>>
DECLARE a crm_pilot_attempts%ROWTYPE; l crm_locations%ROWTYPE; p crm_pilot_config%ROWTYPE;
 t crm_threads%ROWTYPE; o crm_outbox%ROWTYPE; reason text;
BEGIN
 SELECT * INTO a FROM crm_pilot_attempts WHERE id=p_attempt;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO l FROM crm_locations WHERE location_id=a.location_id;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||a.location_id::text,0));
 SELECT * INTO a FROM crm_pilot_attempts WHERE id=p_attempt FOR UPDATE;
 IF a.phase<>'prepared' THEN RETURN NULL; END IF;
 SELECT * INTO p FROM crm_pilot_config WHERE location_id=a.location_id;
 SELECT * INTO o FROM crm_outbox WHERE id=a.outbox_id FOR UPDATE;
 SELECT * INTO t FROM crm_threads WHERE id=o.thread_id FOR UPDATE;
 reason:=crm_pilot_reason(l,t,o,p);
 IF o.status<>'queued' THEN reason:='Queue state changed; do not dispatch'; END IF;
 IF a.policy_revision<>p.revision THEN reason:='Pilot configuration changed; review before release'; END IF;
 IF reason IS NOT NULL THEN
  UPDATE crm_pilot_attempts SET phase='blocked',result=jsonb_build_object('status','blocked','reason',reason) WHERE id=a.id;
  UPDATE crm_outbox SET status=CASE WHEN o.status='queued' THEN 'held' ELSE o.status END,reason=pilot_begin.reason WHERE id=o.id;
  RETURN NULL;
 END IF;
 -- Commit this BEFORE touching the network. Crash/restart from here is unknown
 -- and must never automatically resend the same attempt.
 UPDATE crm_pilot_attempts SET phase='attempting',started_at=now() WHERE id=a.id;
 UPDATE crm_outbox SET status='unknown',reason='Attempt started; reconcile if interrupted',attempted_at=now() WHERE id=o.id;
 RETURN a.request||jsonb_build_object('id',a.id,'simulated',l.connection='simulated');
END; $$;


ALTER FUNCTION "public"."crm_pilot_begin"("p_attempt" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_pilot_finish"("p_attempt" "uuid", "p_result" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE a crm_pilot_attempts%ROWTYPE; o crm_outbox%ROWTYPE; l crm_locations%ROWTYPE;
 v_status text:=p_result->>'status';
BEGIN
 IF v_status NOT IN ('accepted','failed','unknown','blocked') THEN RAISE EXCEPTION 'Invalid dispatch result'; END IF;
 SELECT * INTO a FROM crm_pilot_attempts WHERE id=p_attempt;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT * INTO l FROM crm_locations WHERE location_id=a.location_id;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||a.location_id::text,0));
 SELECT * INTO a FROM crm_pilot_attempts WHERE id=p_attempt FOR UPDATE;
 IF a.phase<>'attempting' THEN RETURN; END IF;
 SELECT * INTO o FROM crm_outbox WHERE id=a.outbox_id FOR UPDATE;
 UPDATE crm_pilot_attempts SET phase='finished',result=p_result,finished_at=now() WHERE id=a.id;
 UPDATE crm_outbox SET status=CASE WHEN status IN ('delivered','failed','undelivered') THEN status ELSE v_status END,
  provider_sid=COALESCE(provider_sid,p_result->>'provider_sid'),reason=left(p_result->>'reason',300) WHERE id=o.id;
 UPDATE crm_threads SET data=data||jsonb_build_object(
  'sms_draft',CASE WHEN v_status IN ('failed','unknown','blocked') AND o.purpose<>'call' THEN o.body ELSE data->>'sms_draft' END,
  'events',(data->'events')||crm_event('dispatch evidence','provider',left(p_result->>'reason',300),v_status,l.connection='simulated'))
  WHERE id=o.thread_id;
END; $$;


ALTER FUNCTION "public"."crm_pilot_finish"("p_attempt" "uuid", "p_result" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_pilot_inbound"("p_account" "text", "p_event" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE l crm_locations%ROWTYPE; p crm_pilot_config%ROWTYPE; t crm_threads%ROWTYPE;
 d jsonb; sid text:=COALESCE(p_event->>'MessageSid',p_event->>'CallSid');
 txt text:=trim(COALESCE(p_event->>'Body','')); is_call boolean:=p_event ? 'CallSid'; v_key text;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE account_sid=p_account;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||l.location_id::text,0));
 SELECT * INTO p FROM crm_pilot_config WHERE location_id=l.location_id;
 IF p.location_id IS NULL OR sid IS NULL OR p_event->>'To' IS DISTINCT FROM l.sender
  OR NOT COALESCE(l.sender=ANY(p.approved_numbers),false)
  OR NOT COALESCE((p_event->>'From')=ANY(p.approved_numbers),false) THEN
  RAISE EXCEPTION 'Provider pilot identities not authorized'; END IF;
 v_key:='pilot:inbound:'||sid;
 INSERT INTO crm_provider_events(tenant_id,location_id,event_key,provider_sid,kind,status,evidence)
 VALUES(l.tenant_id,l.location_id,v_key,sid,CASE WHEN is_call THEN 'inbound_call' ELSE 'inbound' END,'received',p_event)
 ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN '{"duplicate":true}'; END IF;
 SELECT * INTO t FROM crm_threads WHERE location_id=l.location_id AND phone=p_event->>'From' FOR UPDATE;
 IF NOT FOUND THEN
  d:=jsonb_build_object('parent','Guardian verification required','athlete','Athlete not yet verified','age',NULL,
   'stage','New inquiry','revision',0,'hold',NULL,'consent',false,'voice_consent',false,'verified',false,
   'recipient_timezone',NULL,'owner',p.operator_id,'sms_draft','','note_draft','','selection',NULL,
   'booking',NULL,'callback',NULL,'offered','[]'::jsonb,'events','[]'::jsonb,
   'nurture',jsonb_build_object('status','review','reason','Identity and inquiry permission required','due',NULL,'version',1));
  INSERT INTO crm_threads(tenant_id,location_id,phone,data) VALUES(l.tenant_id,l.location_id,p_event->>'From',d) RETURNING * INTO t;
 END IF;
 d:=t.data||jsonb_build_object('revision',(t.data->>'revision')::int+1);
 IF upper(txt) IN ('STOP','STOPALL','UNSUBSCRIBE','CANCEL','END','QUIT','REVOKE','OPTOUT') THEN
  d:=d||'{"hold":"STOP","consent":false,"voice_consent":false}'::jsonb;
  UPDATE crm_outbox SET status='suppressed',reason='STOP suppression' WHERE thread_id=t.id AND status IN ('queued','held');
 END IF;
 IF is_call OR txt~*'call me|speak to|talk to|coach' THEN
  IF d->'callback'='null'::jsonb THEN
   d:=d||jsonb_build_object('callback',jsonb_build_object('id',gen_random_uuid(),'reason',
    CASE WHEN is_call THEN 'Inbound call: staff response required' ELSE 'Parent requested staff contact' END,
    'question',left(txt,500),'due',now(),'status','due','owner',p.operator_id));
  ELSE
   d:=jsonb_set(d,'{callback}',(d->'callback')||jsonb_build_object('status','due','due',now()));
  END IF;
  IF d->>'hold' IS DISTINCT FROM 'STOP' THEN d:=jsonb_set(d,'{hold}','"human"'); END IF;
 END IF;
 d:=d||jsonb_build_object('events',(d->'events')||crm_event(
  CASE WHEN is_call THEN 'inbound call' ELSE 'parent SMS' END,'parent',
  CASE WHEN is_call THEN 'Inbound staff-pilot call queued for staff follow-up' ELSE left(txt,4000) END,
  'received',l.account_sid LIKE 'AC_SYNTH_%'));
 UPDATE crm_threads SET data=d WHERE id=t.id;
 RETURN '{"recorded":true}';
END; $$;


ALTER FUNCTION "public"."crm_pilot_inbound"("p_account" "text", "p_event" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_pilot_manage"("p_location" "uuid", "p_action" "text", "p_payload" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $_$
DECLARE l crm_locations%ROWTYPE; p crm_pilot_config%ROWTYPE; numbers text[]; v_operator uuid;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT FOUND OR NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||p_location::text,0));
 SELECT * INTO p FROM crm_pilot_config WHERE location_id=p_location FOR UPDATE;
 IF p_action='configure' THEN
  IF auth.jwt()->>'app_role'<>'owner' THEN RAISE EXCEPTION 'Owner configuration permission required'; END IF;
  v_operator:=(p_payload->>'operator_id')::uuid;
  IF NOT crm_pilot_operator_allowed(v_operator,l.tenant_id,p_location) THEN
   RAISE EXCEPTION 'Existing explicit operator location grant required; this action grants no access'; END IF;
  SELECT array_agg(value) INTO numbers FROM jsonb_array_elements_text(p_payload->'approved_numbers');
  IF l.sender IS NULL OR COALESCE(cardinality(numbers),0)<2 OR cardinality(numbers)>20 OR EXISTS(
    SELECT 1 FROM unnest(numbers) n WHERE n!~'^\+[1-9][0-9]{7,14}$')
    OR NOT l.sender=ANY(numbers) OR NULLIF(trim(p_payload->>'approval'),'') IS NULL THEN
   RAISE EXCEPTION 'Approved sender, staff test identities and approval evidence required'; END IF;
  IF p_payload->>'staff_handset' IS NOT NULL AND NOT (p_payload->>'staff_handset')=ANY(numbers) THEN
   RAISE EXCEPTION 'Staff handset must be allowlisted'; END IF;
  INSERT INTO crm_pilot_config(location_id,operator_id,staff_handset,approved_numbers,approval,updated_by)
  VALUES(p_location,v_operator,p_payload->>'staff_handset',numbers,left(p_payload->>'approval',2000),auth.uid())
  ON CONFLICT(location_id) DO UPDATE SET operator_id=EXCLUDED.operator_id,staff_handset=EXCLUDED.staff_handset,
   approved_numbers=EXCLUDED.approved_numbers,approval=EXCLUDED.approval,active=false,paused=true,
   revision=crm_pilot_config.revision+1,updated_at=now(),updated_by=auth.uid();
 ELSE
  IF p.location_id IS NULL THEN RAISE EXCEPTION 'Pilot configuration required'; END IF;
  IF auth.uid()<>p.operator_id AND auth.jwt()->>'app_role'<>'owner' THEN RAISE EXCEPTION 'Designated pilot operator required'; END IF;
  IF p_action='pause' THEN
   UPDATE crm_pilot_config SET paused=true,revision=revision+1,updated_at=now(),updated_by=auth.uid() WHERE location_id=p_location;
  ELSIF p_action IN ('start','resume') THEN
   IF auth.uid()<>p.operator_id OR p_payload->>'confirm' IS DISTINCT FROM 'STAFF ONLY' THEN
    RAISE EXCEPTION 'Designated operator must explicitly confirm STAFF ONLY'; END IF;
   IF l.connection='missing' OR l.dispatch_policy IS NULL THEN RAISE EXCEPTION 'Approved connection and contact policy required'; END IF;
   UPDATE crm_pilot_config SET active=true,paused=false,revision=revision+1,updated_at=now(),updated_by=auth.uid() WHERE location_id=p_location;
   -- Never reset attempted/unknown/STOP-suppressed rows. Eligibility is checked
   -- again by prepare and begin, not inferred from this restore action.
   UPDATE crm_outbox SET status='queued',reason='Released for fresh eligibility review'
    WHERE location_id=p_location AND status='held' AND attempted_at IS NULL;
  ELSIF p_action='disconnect' THEN
   IF auth.jwt()->>'app_role'<>'owner' THEN RAISE EXCEPTION 'Owner configuration permission required'; END IF;
   UPDATE crm_locations SET connection='missing' WHERE location_id=p_location;
   UPDATE crm_pilot_config SET paused=true,revision=revision+1,updated_at=now(),updated_by=auth.uid() WHERE location_id=p_location;
  ELSIF p_action='restore' THEN
   IF auth.jwt()->>'app_role'<>'owner' THEN RAISE EXCEPTION 'Owner configuration permission required'; END IF;
   IF l.sender IS NULL OR l.account_sid IS NULL OR l.credential_ref IS NULL THEN RAISE EXCEPTION 'Approved binding must be provisioned server-side first'; END IF;
   UPDATE crm_locations SET connection=CASE WHEN l.account_sid LIKE 'AC_SYNTH_%' THEN 'simulated' ELSE 'rehearsal' END WHERE location_id=p_location;
   UPDATE crm_pilot_config SET paused=true,revision=revision+1,updated_at=now(),updated_by=auth.uid() WHERE location_id=p_location;
  ELSE RAISE EXCEPTION 'Unsupported pilot operation'; END IF;
 END IF;
 INSERT INTO crm_activity(tenant_id,location_id,actor,kind,evidence) VALUES(l.tenant_id,p_location,auth.uid(),
  'pilot '||p_action,jsonb_build_object('approval_recorded',true));
 RETURN crm_pilot_status(p_location);
END; $_$;


ALTER FUNCTION "public"."crm_pilot_manage"("p_location" "uuid", "p_action" "text", "p_payload" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_pilot_operator_allowed"("p_operator" "uuid", "p_tenant" "uuid", "p_location" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
 SELECT COALESCE(claims->>'tenant_id'=p_tenant::text
 AND EXISTS(SELECT 1 FROM staff_locations WHERE user_id=p_operator AND location_id=p_location)
 AND (claims->>'app_role' IN ('owner','admin') OR (claims->>'app_role'='coach' AND EXISTS(
 SELECT 1 FROM crm_operators WHERE user_id=p_operator AND tenant_id=p_tenant AND location_id=p_location
 AND access_role IN ('front_desk','manager'))))
 AND NOT EXISTS(SELECT 1 FROM crm_operators WHERE user_id=p_operator AND location_id=p_location AND access_role='corporate'),false)
 FROM (SELECT custom_access_token_hook(jsonb_build_object('user_id',p_operator,'claims','{}'::jsonb))->'claims' claims) authority;
$$;


ALTER FUNCTION "public"."crm_pilot_operator_allowed"("p_operator" "uuid", "p_tenant" "uuid", "p_location" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_pilot_prepare"("p_location" "uuid", "p_thread" "uuid" DEFAULT NULL::"uuid", "p_worker" boolean DEFAULT false) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
<<pilot_prepare>>
DECLARE l crm_locations%ROWTYPE; p crm_pilot_config%ROWTYPE; o crm_outbox%ROWTYPE;
 t crm_threads%ROWTYPE; reason text; v_id uuid; result jsonb:='[]'; payload jsonb;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 SELECT * INTO p FROM crm_pilot_config WHERE location_id=p_location;
 IF l.location_id IS NULL OR p.location_id IS NULL THEN RETURN '[]'; END IF;
 IF NOT p_worker AND (NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) OR auth.uid()<>p.operator_id) THEN
  RAISE EXCEPTION 'Designated pilot operator required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||p_location::text,0));
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 SELECT * INTO p FROM crm_pilot_config WHERE location_id=p_location;
 IF p_worker THEN UPDATE crm_pilot_config SET last_worker_at=now() WHERE location_id=p_location; END IF;
 FOR o IN SELECT * FROM crm_outbox WHERE location_id=p_location AND status='queued' AND (scheduled_at IS NULL OR scheduled_at<=now())
  AND (p_thread IS NULL OR thread_id=p_thread) ORDER BY created_at FOR UPDATE LOOP
  SELECT * INTO t FROM crm_threads WHERE id=o.thread_id AND location_id=p_location FOR UPDATE;
  reason:=crm_pilot_reason(l,t,o,p);
  IF reason IS NOT NULL THEN
   UPDATE crm_outbox SET status=CASE WHEN pilot_prepare.reason IN ('STOP suppression','Verified booking stopped sales follow-up')
    THEN 'suppressed' ELSE 'held' END,reason=pilot_prepare.reason WHERE id=o.id;
   UPDATE crm_threads SET data=data||jsonb_build_object('sms_draft',CASE WHEN o.purpose='call' THEN data->>'sms_draft' ELSE o.body END) WHERE id=t.id;
   CONTINUE;
  END IF;
  payload:=jsonb_build_object('account_sid',l.account_sid,'sender',l.sender,'recipient',t.phone,
   'staff_handset',p.staff_handset,'credential_ref',l.credential_ref,'callback_url',l.webhook_url,
   'kind',CASE WHEN o.purpose='call' THEN 'call' ELSE 'sms' END,'body',o.body,
   'approval',p.approval,'approved_numbers',to_jsonb(p.approved_numbers));
  INSERT INTO crm_pilot_attempts(location_id,outbox_id,policy_revision,request)
   VALUES(p_location,o.id,p.revision,payload)
   ON CONFLICT(outbox_id) DO UPDATE SET phase='prepared',request=EXCLUDED.request,
    policy_revision=EXCLUDED.policy_revision,result=NULL
    WHERE crm_pilot_attempts.phase IN ('prepared','blocked')
   RETURNING id INTO v_id;
  IF v_id IS NOT NULL THEN result:=result||to_jsonb(v_id); END IF;
 END LOOP;
 RETURN result;
END; $$;


ALTER FUNCTION "public"."crm_pilot_prepare"("p_location" "uuid", "p_thread" "uuid", "p_worker" boolean) OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_locations" (
    "location_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "timezone" "text" NOT NULL,
    "sender" "text",
    "account_sid" "text",
    "credential_ref" "text",
    "webhook_url" "text",
    "callback_owner" "uuid",
    "dispatch_policy" "jsonb",
    "connection" "text" DEFAULT 'missing'::"text" NOT NULL,
    "workflow" "jsonb" DEFAULT '{"enabled": false, "history": [], "version": 1, "wording": "Would you like help finding an evaluation time?", "authority": "draft", "knowledge": "Only offer configured evaluation openings. No pricing, discounts or guarantees are approved.", "delay_minutes": 1440}'::"jsonb" NOT NULL,
    CONSTRAINT "crm_locations_check" CHECK ((("connection" = 'missing'::"text") OR (("sender" IS NOT NULL) AND ("account_sid" IS NOT NULL) AND ("credential_ref" IS NOT NULL)))),
    CONSTRAINT "crm_locations_connection_check" CHECK (("connection" = ANY (ARRAY['missing'::"text", 'simulated'::"text", 'rehearsal'::"text"]))),
    CONSTRAINT "crm_locations_dispatch_policy_check" CHECK ((("dispatch_policy" IS NULL) OR COALESCE(((((("dispatch_policy" ->> 'start_hour'::"text"))::integer >= 0) AND ((("dispatch_policy" ->> 'start_hour'::"text"))::integer <= 23)) AND (((("dispatch_policy" ->> 'end_hour'::"text"))::integer >= 1) AND ((("dispatch_policy" ->> 'end_hour'::"text"))::integer <= 24)) AND ((("dispatch_policy" ->> 'start_hour'::"text"))::integer < (("dispatch_policy" ->> 'end_hour'::"text"))::integer) AND (((("dispatch_policy" ->> 'daily_cap'::"text"))::integer >= 1) AND ((("dispatch_policy" ->> 'daily_cap'::"text"))::integer <= 100)) AND (NULLIF(("dispatch_policy" ->> 'approval'::"text"), ''::"text") IS NOT NULL)), false)))
);


ALTER TABLE "public"."crm_locations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_outbox" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "thread_id" "uuid" NOT NULL,
    "logical_key" "text" NOT NULL,
    "revision" integer NOT NULL,
    "author" "text" NOT NULL,
    "purpose" "text" DEFAULT 'inquiry'::"text" NOT NULL,
    "body" "text" NOT NULL,
    "status" "text" DEFAULT 'queued'::"text" NOT NULL,
    "reason" "text",
    "provider_sid" "text",
    "attempted_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "scheduled_at" timestamp with time zone
);


ALTER TABLE "public"."crm_outbox" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_pilot_config" (
    "location_id" "uuid" NOT NULL,
    "operator_id" "uuid" NOT NULL,
    "staff_handset" "text",
    "approved_numbers" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "approval" "text" DEFAULT ''::"text" NOT NULL,
    "active" boolean DEFAULT false NOT NULL,
    "paused" boolean DEFAULT true NOT NULL,
    "revision" integer DEFAULT 1 NOT NULL,
    "last_worker_at" timestamp with time zone,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_by" "uuid" NOT NULL
);


ALTER TABLE "public"."crm_pilot_config" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_threads" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "phone" "text" NOT NULL,
    "family_id" "uuid",
    "kid_id" "uuid",
    "data" "jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."crm_threads" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_pilot_reason"("l" "public"."crm_locations", "t" "public"."crm_threads", "o" "public"."crm_outbox", "p" "public"."crm_pilot_config") RETURNS "text"
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE d jsonb:=t.data; h int; channel text;
BEGIN
 IF NOT p.active OR p.paused THEN RETURN 'Pilot paused; queued work retained'; END IF;
 IF l.connection='missing' THEN RETURN 'Location disconnected; reconnect and review before release'; END IF;
 IF l.connection NOT IN ('simulated','rehearsal') THEN RETURN 'Unapproved pilot connection'; END IF;
 IF p.approval='' OR l.dispatch_policy IS NULL THEN RETURN 'Approved contact policy required'; END IF;
 IF NOT crm_pilot_operator_allowed(p.operator_id,l.tenant_id,l.location_id) THEN
  RETURN 'Designated operator role or location grant missing'; END IF;
 IF NOT l.sender=ANY(p.approved_numbers) OR NOT t.phone=ANY(p.approved_numbers) THEN
  RETURN 'Sender or destination is not an approved staff test identity'; END IF;
 IF o.author<>'staff' THEN RETURN 'Outbound pilot work requires explicit staff review'; END IF;
 IF NOT EXISTS(SELECT 1 FROM crm_actions a WHERE a.location_id=l.location_id
  AND a.key=o.logical_key AND a.actor=p.operator_id AND a.thread_id=t.id
  AND a.payload->>'kind' IN ('send','call')) THEN
  RETURN 'Designated operator review evidence required'; END IF;
 IF d->>'hold'='STOP' THEN RETURN 'STOP suppression'; END IF;
 IF NOT crm_reply_identity_allowed(d) THEN RETURN 'Contact details need review'; END IF;
 channel:=CASE WHEN o.purpose='call' THEN 'voice_consent' ELSE 'consent' END;
 IF NOT COALESCE((d->>channel)::boolean,false) THEN RETURN 'Recorded inquiry permission required'; END IF;
 IF o.revision<>(d->>'revision')::int THEN RETURN 'Conversation changed; staff review required'; END IF;
 IF o.purpose='inquiry' AND d->'booking'<>'null'::jsonb THEN RETURN 'Verified booking stopped sales follow-up'; END IF;
 IF o.purpose='call' AND (p.staff_handset IS NULL OR NOT p.staff_handset=ANY(p.approved_numbers)
  OR p.staff_handset IN (l.sender,t.phone)) THEN RETURN 'Distinct approved staff handset required'; END IF;
 IF NULLIF(d->>'recipient_timezone','') IS NULL THEN RETURN 'Recipient timezone unresolved'; END IF;
 h:=extract(hour FROM now() AT TIME ZONE l.timezone);
 IF h<(l.dispatch_policy->>'start_hour')::int OR h>=(l.dispatch_policy->>'end_hour')::int THEN
  RETURN 'Outside facility contact window'; END IF;
 h:=extract(hour FROM now() AT TIME ZONE (d->>'recipient_timezone'));
 IF h<(l.dispatch_policy->>'start_hour')::int OR h>=(l.dispatch_policy->>'end_hour')::int THEN
  RETURN 'Outside recipient contact window'; END IF;
 IF crm_contact_attempt_count(l.location_id,t.id,t.phone)>=(l.dispatch_policy->>'daily_cap')::int THEN
  RETURN 'Approved contact cap reached'; END IF;
 IF o.body='' OR o.body~'\{\{|\[[^]]*\]' THEN RETURN 'Reviewed resolved content required'; END IF;
 RETURN NULL;
END; $$;


ALTER FUNCTION "public"."crm_pilot_reason"("l" "public"."crm_locations", "t" "public"."crm_threads", "o" "public"."crm_outbox", "p" "public"."crm_pilot_config") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_pilot_receipt"("p_attempt" "uuid", "p_leg" "text", "p_event" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE a crm_pilot_attempts%ROWTYPE; l crm_locations%ROWTYPE; o crm_outbox%ROWTYPE;
 t crm_threads%ROWTYPE; sid text:=COALESCE(p_event->>'MessageSid',p_event->>'CallSid');
 v_status text:=COALESCE(p_event->>'MessageStatus',p_event->>'CallStatus');
 expected text; v_key text; d jsonb; next_status text; event_kind text;
BEGIN
 SELECT * INTO a FROM crm_pilot_attempts WHERE id=p_attempt;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unknown pilot attempt'; END IF;
 SELECT * INTO l FROM crm_locations WHERE location_id=a.location_id;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||a.location_id::text,0));
 SELECT * INTO a FROM crm_pilot_attempts WHERE id=p_attempt FOR UPDATE;
 SELECT * INTO o FROM crm_outbox WHERE id=a.outbox_id FOR UPDATE;
 expected:=CASE WHEN p_leg='staff' THEN a.request->>'staff_handset' ELSE a.request->>'recipient' END;
 IF sid IS NULL OR a.phase NOT IN ('attempting','finished') OR
  p_event->>'AccountSid' IS DISTINCT FROM a.request->>'account_sid' OR
  p_event->>'From' IS DISTINCT FROM a.request->>'sender' OR p_event->>'To' IS DISTINCT FROM expected OR
  NOT COALESCE((a.request->'approved_numbers') ? expected,false) OR
  NOT COALESCE((a.request->'approved_numbers') ? (p_event->>'From'),false) THEN
  RAISE EXCEPTION 'Provider attempt identities not authorized'; END IF;
 IF (o.purpose='call' AND (p_leg NOT IN ('staff','recipient') OR NOT p_event ? 'CallSid'))
  OR (o.purpose<>'call' AND (p_leg<>'sms' OR NOT p_event ? 'MessageSid')) THEN
  RAISE EXCEPTION 'Provider leg mismatch'; END IF;
 IF (p_leg='sms' AND v_status NOT IN ('accepted','queued','sending','sent','delivered','undelivered','failed'))
  OR (p_leg<>'sms' AND v_status NOT IN ('queued','initiated','ringing','in-progress','completed','busy','no-answer','failed','canceled')) THEN
  RAISE EXCEPTION 'Unknown provider status'; END IF;
 IF p_leg IN ('sms','staff') AND o.provider_sid IS NOT NULL AND o.provider_sid<>sid THEN
  RAISE EXCEPTION 'Provider attempt identity conflict'; END IF;
 IF p_leg='recipient' AND (NULLIF(p_event->>'ParentCallSid','') IS NULL OR
  (o.provider_sid IS NOT NULL AND o.provider_sid<>p_event->>'ParentCallSid')) THEN
  RAISE EXCEPTION 'Provider parent bridge mismatch'; END IF;
 event_kind:=CASE WHEN p_leg='sms' THEN 'sms_status' ELSE 'call_'||p_leg||'_status' END;
 v_key:='pilot:'||p_leg||':'||sid||':'||v_status;
 INSERT INTO crm_provider_events(tenant_id,location_id,event_key,provider_sid,kind,status,evidence)
 VALUES(l.tenant_id,l.location_id,v_key,sid,event_kind,v_status,p_event||jsonb_build_object('attempt_id',a.id))
 ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN '{"duplicate":true}'; END IF;
 SELECT * INTO t FROM crm_threads WHERE id=o.thread_id FOR UPDATE;
 d:=t.data;
 IF p_leg='sms' THEN
  next_status:=CASE WHEN o.status IN ('delivered','failed','undelivered') THEN o.status ELSE v_status END;
  UPDATE crm_outbox SET provider_sid=COALESCE(provider_sid,sid),status=next_status,
   reason='Signed SMS receipt: '||v_status WHERE id=o.id;
 ELSE
  -- A completed staff bridge does not prove the recipient answered, and even
  -- recipient answer can be voicemail. Only a staff disposition completes the
  -- human callback. Keep each leg's evidence separate.
  next_status:=p_leg||'_leg_'||v_status;
  UPDATE crm_outbox SET reason=CASE WHEN p_leg='staff' THEN
   'Staff bridge '||v_status||'; recipient answer not established'
   ELSE 'Recipient leg '||v_status||'; staff disposition required' END WHERE id=o.id;
  IF p_leg='staff' THEN UPDATE crm_outbox SET provider_sid=COALESCE(provider_sid,sid) WHERE id=o.id; END IF;
  IF p_leg='recipient' THEN UPDATE crm_outbox SET provider_sid=COALESCE(provider_sid,p_event->>'ParentCallSid') WHERE id=o.id; END IF;
  IF v_status IN ('busy','no-answer','failed','canceled')
   AND o.status NOT IN ('completed','no-answer','busy','failed') THEN
   IF d->'callback'='null'::jsonb THEN
    d:=d||jsonb_build_object('callback',jsonb_build_object('id',gen_random_uuid(),'reason',
     'Call not connected: '||v_status,'question','Staff follow-up required','due',now(),'status','due',
     'owner',(SELECT operator_id FROM crm_pilot_config WHERE location_id=l.location_id)));
   ELSE d:=jsonb_set(d,'{callback,status}','"due"'); END IF;
  END IF;
 END IF;
 d:=d||jsonb_build_object('revision',(d->>'revision')::int+1,
  'events',(d->'events')||crm_event('provider receipt','provider',
   CASE WHEN p_leg='staff' THEN 'Staff bridge '||v_status||'; recipient answer not established'
    ELSE p_leg||' receipt: '||v_status END,next_status,l.account_sid LIKE 'AC_SYNTH_%'));
 IF p_leg='sms' AND v_status IN ('failed','undelivered') THEN d:=jsonb_set(d,'{sms_draft}',to_jsonb(o.body)); END IF;
 UPDATE crm_threads SET data=d WHERE id=t.id;
 RETURN jsonb_build_object('recorded',true,'status',next_status);
END; $$;


ALTER FUNCTION "public"."crm_pilot_receipt"("p_attempt" "uuid", "p_leg" "text", "p_event" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_pilot_status"("p_location" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE result jsonb;
BEGIN
 result:=crm_pilot_status_inquiry(p_location); -- retains the location gate
 RETURN result||jsonb_build_object('location_id',p_location,
  'sender',(SELECT sender FROM crm_locations WHERE location_id=p_location),
  'callback_url',(SELECT webhook_url FROM crm_locations WHERE location_id=p_location),
  'staff_handset',(SELECT staff_handset FROM crm_pilot_config WHERE location_id=p_location),
  'approved_numbers',COALESCE((SELECT to_jsonb(approved_numbers) FROM crm_pilot_config WHERE location_id=p_location),'[]'));
END; $$;


ALTER FUNCTION "public"."crm_pilot_status"("p_location" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_pilot_status_inquiry"("p_location" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE l crm_locations%ROWTYPE; p crm_pilot_config%ROWTYPE;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT FOUND OR NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN
  RAISE EXCEPTION 'Location not authorized'; END IF;
 SELECT * INTO p FROM crm_pilot_config WHERE location_id=p_location;
 RETURN jsonb_build_object('configured',p.location_id IS NOT NULL,'active',COALESCE(p.active,false),
  'paused',COALESCE(p.paused,true),'operator_id',p.operator_id,
  'connection',l.connection,'can_configure',auth.jwt()->>'app_role'='owner',
  'approval_recorded',COALESCE(p.approval<>'',false),
  'allowlist_count',COALESCE(cardinality(p.approved_numbers),0),
  'staff_handset_configured',p.staff_handset IS NOT NULL,
  'operator_authorized',COALESCE(crm_pilot_operator_allowed(p.operator_id,l.tenant_id,p_location),false),
  'last_worker_at',p.last_worker_at,
  'next_action',CASE WHEN p.location_id IS NULL THEN 'Owner must approve the pilot operator and staff-only identities'
   WHEN l.connection='missing' THEN 'Owner must restore the approved sender; preserve holds and history'
   WHEN NOT p.active OR p.paused THEN 'Designated operator must explicitly start or resume the staff-only rehearsal'
   ELSE 'Staff-reviewed queue is eligible for dispatch-time checks; provider verification is separate' END,
  'outbox',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',o.id,'thread_id',o.thread_id,
   'status',o.status,'reason',o.reason,'purpose',o.purpose,'attempted_at',o.attempted_at,
   'created_at',o.created_at,'evidence',COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'kind',e.kind,'status',e.status,'at',e.received_at)) FROM crm_provider_events e
    WHERE e.location_id=p_location AND e.provider_sid=o.provider_sid),'[]'::jsonb)))
   FROM crm_outbox o WHERE o.location_id=p_location),'[]'::jsonb));
END; $$;


ALTER FUNCTION "public"."crm_pilot_status_inquiry"("p_location" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_prospect_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.kid_id IS NULL AND NOT EXISTS(
   SELECT 1 FROM public.crm_lead_appointments a JOIN public.crm_lead_calendars c ON c.id=a.calendar_id
   WHERE a.id=NEW.lead_appointment_id AND a.booking_id=NEW.id AND a.thread_id=NEW.crm_prospect_id
     AND c.tenant_id=NEW.tenant_id AND c.location_id=NEW.location_id)
 AND (NEW.crm_prospect_id IS NULL OR NOT EXISTS(
   SELECT 1 FROM public.crm_threads t WHERE t.id=NEW.crm_prospect_id
     AND t.tenant_id=NEW.tenant_id AND t.location_id=NEW.location_id AND (t.data->>'verified')::boolean))
 THEN RAISE EXCEPTION 'verified_prospect_required'; END IF;
 RETURN NEW;
END; $$;


ALTER FUNCTION "public"."crm_prospect_guard"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_provider_event"("p_account" "text", "p_destination" "text", "p_event" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE l crm_locations%ROWTYPE; sid text; stopped boolean; t crm_threads%ROWTYPE; result jsonb;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE account_sid=p_account AND sender=p_destination AND connection<>'missing';
 IF l.location_id IS NULL THEN RAISE EXCEPTION 'Provider binding denied'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||l.location_id::text,0));
 IF p_event->>'kind' IN ('inbound','inbound_call') AND
 (SELECT count(*) FROM crm_threads WHERE location_id=l.location_id AND phone=p_event->>'From')>1 THEN
  sid:=COALESCE(p_event->>'MessageSid',p_event->>'CallSid');
  IF NULLIF(sid,'') IS NULL THEN RAISE EXCEPTION 'Provider event identity required'; END IF;
  IF EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id=l.location_id AND kind='match' AND external_key='inbound:'||sid)
   THEN RETURN jsonb_build_object('duplicate',true); END IF;
  stopped:=upper(trim(p_event->>'Body')) IN ('STOP','STOPALL','UNSUBSCRIBE','CANCEL','END','QUIT','REVOKE','OPTOUT');
  IF stopped THEN
   UPDATE crm_threads SET data=data||jsonb_build_object('hold','STOP','consent',false,'voice_consent',false,
    'revision',(data->>'revision')::int+1) WHERE location_id=l.location_id AND phone=p_event->>'From';
   UPDATE crm_outbox SET status='suppressed',reason='STOP on shared endpoint' WHERE location_id=l.location_id
    AND thread_id IN (SELECT id FROM crm_threads WHERE location_id=l.location_id AND phone=p_event->>'From') AND status IN ('queued','held');
  END IF;
  PERFORM crm_suite_record(l.location_id,'match','inbound:'||sid,jsonb_build_object('status','unresolved','provider_sid',sid,
   'reason',CASE WHEN stopped THEN 'STOP applied to every matching endpoint; private identity still unresolved' ELSE 'Inbound quarantined: endpoint belongs to multiple private threads' END,
   'event',p_event,'next_action','Staff must verify the intended adult before attaching this content'));
  RETURN jsonb_build_object('recorded',true,'quarantined',true,'stop_applied',COALESCE(stopped,false));
 END IF;
 result:=crm_provider_event_inquiry(p_account,p_destination,p_event);
 IF p_event->>'kind'='inbound' THEN
  UPDATE crm_suite_records r SET data=data||jsonb_build_object('next_at',now()),updated_at=now()
  WHERE location_id=l.location_id AND kind='run' AND data->>'status'='waiting'
  AND data->'snapshot'->'published_steps'->((data->>'cursor')::int)->>'type'='reply_or_timeout'
  AND data->>'thread_id' IN (SELECT id::text FROM crm_threads WHERE location_id=l.location_id AND phone=p_event->>'From');
 END IF;
 RETURN result;
END; $$;


ALTER FUNCTION "public"."crm_provider_event"("p_account" "text", "p_destination" "text", "p_event" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_provider_event_inquiry"("p_account" "text", "p_destination" "text", "p_event" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE l crm_locations%ROWTYPE; t crm_threads%ROWTYPE; d jsonb; o crm_outbox%ROWTYPE;
 sid text:=COALESCE(p_event->>'MessageSid',p_event->>'CallSid'); kind text:=p_event->>'kind';
 status text:=COALESCE(p_event->>'MessageStatus',p_event->>'CallStatus','received');
 v_event_key text; previous text; next_status text; txt text:=trim(COALESCE(p_event->>'Body','')); sim boolean; is_new boolean:=false;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE account_sid=p_account AND sender=p_destination AND connection<>'missing';
 IF NOT FOUND OR sid IS NULL THEN RAISE EXCEPTION 'Provider binding denied'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||l.location_id::text,0));
 sim:=l.connection='simulated';
 v_event_key:=sid||':'||kind||':'||status;
 IF EXISTS(SELECT 1 FROM crm_provider_events WHERE location_id=l.location_id AND crm_provider_events.event_key=v_event_key) THEN RETURN jsonb_build_object('duplicate',true); END IF;
 INSERT INTO crm_provider_events(tenant_id,location_id,event_key,provider_sid,kind,status,evidence)
 VALUES(l.tenant_id,l.location_id,v_event_key,sid,kind,status,p_event);
 IF kind IN ('inbound','inbound_call') THEN
  SELECT * INTO t FROM crm_threads WHERE location_id=l.location_id AND phone=p_event->>'From' FOR UPDATE;
  IF NOT FOUND THEN
   is_new:=true;
   INSERT INTO crm_threads(tenant_id,location_id,phone,data)
   VALUES(l.tenant_id,l.location_id,p_event->>'From',jsonb_build_object('parent','Unverified parent','athlete','Athlete not yet verified','age',0,
    'stage','New inquiry','revision',0,'hold',NULL,'consent',false,'verified',false,'owner',NULL,
    'sms_draft','','note_draft','','selection',NULL,'booking',NULL,'callback',NULL,'events','[]'::jsonb,'offered','[]'::jsonb,
    'nurture',jsonb_build_object('status','waiting','reason','Inbound inquiry does not grant outreach permission','version',l.workflow->'version',
     'wording',l.workflow->>'wording','due',now()+make_interval(mins=>(l.workflow->>'delay_minutes')::int)))) RETURNING * INTO t;
  END IF;
  d:=t.data;
  IF upper(txt) IN ('STOP','STOPALL','UNSUBSCRIBE','CANCEL','END','QUIT','REVOKE','OPTOUT') THEN
   d:=d||jsonb_build_object('hold','STOP','consent',false);
   UPDATE crm_outbox SET status='suppressed',reason='STOP suppression' WHERE thread_id=t.id AND crm_outbox.status='queued';
  END IF;
  IF kind='inbound_call' OR lower(txt)~'(coach|call me)' THEN
   IF d->'callback'='null'::jsonb THEN
    d:=d||jsonb_build_object('callback',jsonb_build_object('id',gen_random_uuid(),'reason',CASE WHEN kind='inbound_call' THEN 'Incoming / missed facility call' ELSE 'Parent requests coach' END,
    'question',txt,'due',now()+interval '1 hour','status',CASE WHEN COALESCE(l.callback_owner::text,d->>'owner') IS NULL THEN 'unassigned' ELSE 'due' END,
    'owner',COALESCE(l.callback_owner::text,d->>'owner','Staff queue')));
   END IF;
   IF d->>'hold' IS DISTINCT FROM 'STOP' THEN d:=jsonb_set(d,'{hold}','"human"'); END IF;
  END IF;
  d:=d||jsonb_build_object('revision',(d->>'revision')::int+1,'events',(d->'events')||crm_event(CASE WHEN kind='inbound_call' THEN 'call' ELSE 'parent SMS' END,'parent',txt,status,sim));
  IF NOT is_new AND d->'nurture'->>'status'<>'stopped' THEN
   d:=jsonb_set(jsonb_set(d,'{nurture,reason}','"Parent reply routed to active conversation; staff review"'),'{nurture,status}','"replied"');
   UPDATE crm_outbox SET status='suppressed',reason='Parent replied; staff review' WHERE thread_id=t.id AND crm_outbox.status='queued' AND author='workflow';
  END IF;
  UPDATE crm_threads SET data=d WHERE id=t.id;
 ELSE
  SELECT * INTO o FROM crm_outbox WHERE location_id=l.location_id AND provider_sid=sid FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('recorded',true,'reconciliation','Unmatched provider reference retained'); END IF;
  IF p_event->>'To' IS DISTINCT FROM (SELECT phone FROM crm_threads WHERE id=o.thread_id) THEN
   RAISE EXCEPTION 'Provider recipient mismatch'; END IF;
  IF status NOT IN ('queued','accepted','sending','sent','delivered','undelivered','failed','initiated','ringing','in-progress','completed','busy','no-answer','canceled') THEN RAISE EXCEPTION 'Unknown provider status'; END IF;
  previous:=o.status;
  -- First terminal status is sticky; retain every conflicting receipt in events.
  next_status:=CASE WHEN previous IN ('delivered','undelivered','failed','completed','busy','no-answer','canceled') THEN previous
   WHEN status IN ('delivered','undelivered','failed','completed','busy','no-answer','canceled') THEN status
   WHEN kind='call_status' AND array_position(ARRAY['queued','initiated','ringing','in-progress'],status)<array_position(ARRAY['queued','initiated','ringing','in-progress'],previous) THEN previous
   WHEN array_position(ARRAY['queued','accepted','sending','sent'],status)<array_position(ARRAY['queued','accepted','sending','sent'],previous) THEN previous
   ELSE status END;
  UPDATE crm_outbox SET status=next_status WHERE id=o.id;
  SELECT * INTO t FROM crm_threads WHERE id=o.thread_id FOR UPDATE;
  UPDATE crm_threads SET data=data||jsonb_build_object('revision',(data->>'revision')::int+1,
   'events',(data->'events')||crm_event('provider receipt','provider','Observed '||status||'; retained state '||next_status,next_status,sim)) WHERE id=t.id;
  IF kind='call_status' AND next_status IN ('completed','busy','no-answer','failed','canceled') THEN
   UPDATE crm_threads SET data=jsonb_set(data,'{events}',(SELECT jsonb_agg(
    CASE WHEN e->>'kind'='call' AND e->>'status'='initiated' THEN e||jsonb_build_object('status',next_status) ELSE e END)
    FROM jsonb_array_elements(data->'events') e)) WHERE id=t.id;
  END IF;
 END IF;
 INSERT INTO crm_activity(tenant_id,location_id,thread_id,kind,evidence) VALUES(l.tenant_id,l.location_id,t.id,'provider event',jsonb_build_object('sid',sid,'status',status,'kind',kind));
 RETURN jsonb_build_object('recorded',true);
END; $$;


ALTER FUNCTION "public"."crm_provider_event_inquiry"("p_account" "text", "p_destination" "text", "p_event" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_reevaluate"("p_location" "uuid", "p_complete" "uuid" DEFAULT NULL::"uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE t uuid:=(auth.jwt()->>'tenant_id')::uuid;
BEGIN
 IF NOT COALESCE(crm_can_access(t,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 IF p_complete IS NOT NULL THEN UPDATE crm_internal_tasks SET status='complete',completed_at=now() WHERE id=p_complete AND location_id=p_location AND tenant_id=t; END IF;
 -- Due today through ten days; missing/overdue dates do not satisfy the rule.
 INSERT INTO crm_internal_tasks(tenant_id,location_id,kid_id,due_at,reason)
 SELECT DISTINCT t,p_location,b.kid_id,now(),'Upcoming canonical visit plus next payment within ten days. INTERNAL ONLY.'
 FROM bookings b JOIN memberships m ON m.kid_id=b.kid_id AND m.tenant_id=b.tenant_id
 WHERE b.tenant_id=t AND b.location_id=p_location AND b.status='confirmed' AND b.scheduled_start>now()
 AND NULLIF(to_jsonb(m)->>'next_billing_at','')::timestamptz BETWEEN now() AND now()+interval '10 days'
 ON CONFLICT(location_id,kid_id,kind) DO UPDATE SET due_at=now()+interval '1 day'
 WHERE crm_internal_tasks.status<>'complete' AND crm_internal_tasks.due_at<now();
 RETURN COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM crm_internal_tasks x WHERE location_id=p_location),'[]');
END; $$;


ALTER FUNCTION "public"."crm_reevaluate"("p_location" "uuid", "p_complete" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_reminder_observer"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM crm_threads WHERE location_id=NEW.location_id AND (id=NEW.crm_prospect_id OR kid_id=NEW.kid_id)) THEN
  INSERT INTO crm_reminder_intents(booking_id,tenant_id,location_id,due_at,status)
  VALUES(NEW.id,NEW.tenant_id,NEW.location_id,NEW.scheduled_start-interval '24 hours',
   CASE WHEN NEW.status='confirmed' THEN 'staff_review' ELSE 'cancelled' END)
  ON CONFLICT(booking_id) DO UPDATE SET due_at=EXCLUDED.due_at,status=EXCLUDED.status,
   revision=crm_reminder_intents.revision+1,reason='Canonical booking changed; reminder recalculated, sales nurture not restarted';
 END IF;
 RETURN NEW;
END; $$;


ALTER FUNCTION "public"."crm_reminder_observer"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_reply_identity_allowed"("d" "jsonb") RETURNS boolean
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
 SELECT COALESCE((d->>'verified')::boolean,false) OR
   COALESCE((d->>'contact_reviewed')::boolean,false);
$$;


ALTER FUNCTION "public"."crm_reply_identity_allowed"("d" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_snapshot"("p_location" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE l crm_locations%ROWTYPE; v_threads jsonb; v_slots jsonb;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT FOUND OR NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 SELECT COALESCE(jsonb_agg(t.data||jsonb_build_object('id',t.id,'phone',t.phone,'family_id',t.family_id,'kid_id',t.kid_id) ORDER BY t.data->'nurture'->>'due'),'[]') INTO v_threads
 FROM crm_threads t WHERE location_id=p_location;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',s.id,'starts_at',s.starts_at,'ends_at',s.ends_at,
 'coach',c.first_name||' '||c.last_name,'cage',s.cage_number,
 'available',s.starts_at>now() AND NOT EXISTS(SELECT 1 FROM bookings b WHERE b.location_id=p_location
 AND b.status NOT IN ('cancelled','no_show') AND b.scheduled_start<s.ends_at AND b.scheduled_end>s.starts_at
 AND (b.coach_id=s.coach_id OR b.cage_number=s.cage_number))
 AND booking_capacity_has_room(l.tenant_id,p_location,false,s.starts_at,s.ends_at,NULL,1)) ORDER BY s.starts_at),'[]') INTO v_slots
 FROM crm_evaluation_openings s JOIN coaches c ON c.id=s.coach_id AND c.is_active AND c.tenant_id=l.tenant_id
 JOIN coach_locations cl ON cl.coach_id=c.id AND cl.location_id=p_location
 JOIN session_types st ON st.id=s.session_type_id AND st.tenant_id=l.tenant_id AND st.is_active
 JOIN crm_evaluation_services es ON es.location_id=p_location AND es.tenant_id=l.tenant_id AND es.session_type_id=st.id
 JOIN scheduling_resources r ON r.location_id=p_location AND r.tenant_id=l.tenant_id AND r.cage_number=s.cage_number AND r.is_active AND r.purpose IN ('instruction','both')
 WHERE s.location_id=p_location AND s.tenant_id=l.tenant_id AND s.ends_at=s.starts_at+make_interval(mins=>st.duration_minutes)
 AND EXISTS(SELECT 1 FROM coach_availability ca WHERE ca.coach_id=s.coach_id AND ca.location_id=p_location AND ca.tenant_id=l.tenant_id
 AND ca.day_of_week=extract(dow FROM s.starts_at AT TIME ZONE l.timezone)
 AND (s.starts_at AT TIME ZONE l.timezone)::time>=ca.start_time AND (s.ends_at AT TIME ZONE l.timezone)::time<=ca.end_time
 AND (s.starts_at AT TIME ZONE l.timezone)::date=(s.ends_at AT TIME ZONE l.timezone)::date
 AND (ca.effective_from IS NULL OR ca.effective_from<=(s.starts_at AT TIME ZONE l.timezone)::date)
 AND (ca.effective_until IS NULL OR ca.effective_until>=(s.starts_at AT TIME ZONE l.timezone)::date));
 RETURN jsonb_build_object('location',jsonb_build_object('id',p_location,'name',(SELECT name FROM locations WHERE id=p_location),
 'timezone',l.timezone,'sender',COALESCE(l.sender,'Not connected'),'connection',l.connection,'simulated',l.connection='simulated'),
 'threads',v_threads,'slots',v_slots,'workflow',l.workflow,
 'internal_tasks',COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM crm_internal_tasks x WHERE x.location_id=p_location),'[]'),
 'reminders',COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM crm_reminder_intents x WHERE x.location_id=p_location),'[]'));
END; $$;


ALTER FUNCTION "public"."crm_snapshot"("p_location" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_suite_advance"("p_location" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
<<advance>>
DECLARE r crm_suite_records%ROWTYPE; w crm_suite_records%ROWTYPE; t crm_threads%ROWTYPE;
 d jsonb; steps jsonb; s jsonb; snap jsonb; visits jsonb; cursor int; n int; target text; result text;
 v_id uuid; reason text; out_id uuid;
BEGIN
 FOR r IN SELECT * FROM crm_suite_records WHERE location_id=p_location AND kind='run'
  AND data->>'status' IN ('active','waiting') AND (data->>'next_at')::timestamptz<=now()
  ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 100 LOOP
  SELECT * INTO t FROM crm_threads WHERE id=(r.data->>'thread_id')::uuid AND location_id=p_location FOR UPDATE;
  SELECT * INTO w FROM crm_suite_records WHERE id=(r.data->>'workflow_id')::uuid AND location_id=p_location AND kind='workflow';
  d:=r.data; steps:=d->'snapshot'->'published_steps'; cursor:=(d->>'cursor')::int;
  reason:=NULL;
  IF t.id IS NULL OR w.id IS NULL THEN reason:='Missing authoritative thread/workflow';
  ELSIF t.data->>'hold'='STOP' THEN reason:='STOP';
  ELSIF t.data->>'hold' IS NOT NULL THEN reason:='Human/identity hold';
  ELSIF COALESCE((w.data->>'pause_outbound')::boolean,true) THEN
   CONTINUE; -- no catch-up: the next check evaluates only this one run cursor
  ELSIF t.data->'booking'->>'status'='confirmed' AND
   (d->'snapshot'->>'trigger') NOT IN ('booking','attendance','enrollment') AND
   (d->>'entry_booking_id') IS DISTINCT FROM (t.data->'booking'->>'id') THEN reason:='Authoritative booking goal';
  END IF;
  IF reason IS NOT NULL THEN
   d:=d||jsonb_build_object('status',CASE WHEN reason='Authoritative booking goal' THEN 'exited' ELSE 'held' END,'reason',reason);
   UPDATE crm_outbox SET status='suppressed',reason=advance.reason WHERE location_id=p_location
    AND logical_key LIKE 'run:'||r.id||':%' AND status IN ('queued','held');
  ELSE
   FOR n IN 1..16 LOOP
    s:=steps->cursor;
    IF s IS NULL THEN d:=d||'{"status":"exited","reason":"End of pinned version"}'; EXIT; END IF;
    visits:=COALESCE(d->'visits','{}'); result:=''; target:=NULL;
    IF COALESCE((visits->>(s->>'id'))::int,0)>=3 THEN
     d:=d||'{"status":"held","reason":"Bounded loop limit: staff review"}'; EXIT;
    END IF;
    visits:=jsonb_set(visits,ARRAY[s->>'id'],to_jsonb(COALESCE((visits->>(s->>'id'))::int,0)+1));
    d:=jsonb_set(d,'{visits}',visits);
    CASE s->>'type'
    WHEN 'exit' THEN d:=d||'{"status":"exited","reason":"Goal/exit step"}'; result:='Exited';
    WHEN 'wait','reply_or_timeout' THEN
     IF d->>'waiting_step' IS DISTINCT FROM s->>'id' THEN
      d:=d||jsonb_build_object('status','waiting','waiting_step',s->>'id','wait_started',now(),
       'next_at',now()+make_interval(mins=>(s->>'minutes')::int));
      result:='Waiting from first execution; no backdated catch-up';
     ELSE
      IF s->>'type'='reply_or_timeout' THEN
       IF EXISTS(SELECT 1 FROM jsonb_array_elements(t.data->'events') e WHERE e->>'author'='parent'
        AND (e->>'at')::timestamptz>(d->>'wait_started')::timestamptz) THEN target:=s->>'yes'; result:='Parent replied';
       ELSE target:=s->>'no'; result:='Timeout elapsed'; END IF;
      END IF;
      d:=(d-'waiting_step')||'{"status":"active"}';
     END IF;
    WHEN 'branch' THEN
      result:=CASE WHEN s->>'field'='verified' THEN 'guardian_verified' ELSE s->>'field' END;
      IF NOT (t.data ? result) OR t.data->result='null'::jsonb THEN target:=s->>'unknown'; result:='Unknown path';
      ELSIF t.data->>result=s->>'equals' THEN target:=s->>'yes'; result:='Matched path';
     ELSE target:=s->>'no'; result:='Not matched path'; END IF;
    WHEN 'task' THEN
     PERFORM crm_execute(p_location,jsonb_build_object('kind','callback','key','run:'||r.id||':'||cursor,
      'thread_id',t.id,'revision',(t.data->>'revision')::int,'text',s->>'text'));
     result:='One durable staff callback; human hold set';
    WHEN 'tag' THEN
     IF NOT EXISTS(SELECT 1 FROM crm_suite_records WHERE id=(s->>'tag_id')::uuid AND location_id=p_location
      AND kind='tag' AND NOT COALESCE((data->>'archived')::boolean,false) AND data->>'entity'='opportunity') THEN
      d:=d||'{"status":"held","reason":"Active opportunity tag required"}'; EXIT;
     END IF;
     PERFORM crm_suite_record(p_location,'tagging',(s->>'tag_id')||':'||t.id,
      jsonb_build_object('tag_id',s->>'tag_id','entity_type','opportunity','entity_id',t.id,'thread_id',t.id,'reason','Pinned workflow step'));
     result:='Opportunity tag applied';
    WHEN 'draft','sms' THEN
     IF EXISTS(SELECT 1 FROM crm_outbox WHERE location_id=p_location AND logical_key='run:'||r.id||':'||cursor AND status='unknown') THEN
      d:=d||'{"status":"held","reason":"Provider outcome unknown; never automatically resend"}'; EXIT;
     END IF;
     -- Reviewed/delegated permissions still pass through the existing native
     -- action boundary and provider policy; never infer consent from a tag.
     IF s->>'type'='sms' AND d->'snapshot'->>'authority'='delegated'
      AND COALESCE((d->'snapshot'->>'approved_sms')::boolean,false) THEN
      PERFORM crm_execute(p_location,jsonb_build_object('kind','send','source','agent','key','run:'||r.id||':'||cursor,
       'thread_id',t.id,'revision',(t.data->>'revision')::int,'text',s->>'text'));
      result:='Queued for current native permission checks; not delivered';
     ELSE
      IF COALESCE(t.data->>'sms_draft','')<>'' THEN
       PERFORM crm_suite_record(p_location,'assistant_draft',r.id||':'||cursor,
        jsonb_build_object('thread_id',t.id,'text',s->>'text','version',d->'version','reason','Preserved existing human draft'));
       result:='Suggestion saved separately; human draft preserved';
      ELSE
       PERFORM crm_execute(p_location,jsonb_build_object('kind','save_sms','key','run:'||r.id||':'||cursor,
        'thread_id',t.id,'revision',(t.data->>'revision')::int,'text',s->>'text'));
       result:='Editable draft only; no outreach';
      END IF;
     END IF;
     d:=d||jsonb_build_object('next_at',now()+interval '1 minute'); -- one contact action per check
    ELSE d:=d||'{"status":"held","reason":"Unsupported node"}'; result:='Unsupported';
    END CASE;
    d:=jsonb_set(d,'{history}',COALESCE(d->'history','[]')||jsonb_build_array(jsonb_build_object('id',s->>'id','type',s->>'type','result',result,'at',now())));
    IF d->>'status' IN ('held','exited') OR d->>'waiting_step'=s->>'id' THEN EXIT; END IF;
    IF target IS NOT NULL THEN
     SELECT ordinality::int-1 INTO cursor FROM jsonb_array_elements(steps) WITH ORDINALITY x WHERE value->>'id'=target;
    ELSIF s?'next' THEN SELECT ordinality::int-1 INTO cursor FROM jsonb_array_elements(steps) WITH ORDINALITY WHERE value->>'id'=s->>'next';
    ELSE cursor:=cursor+1; END IF;
    d:=jsonb_set(d,'{cursor}',to_jsonb(cursor));
    SELECT * INTO t FROM crm_threads WHERE id=t.id;
    IF s->>'type' IN ('draft','sms','task') THEN EXIT; END IF;
   END LOOP;
  END IF;
  UPDATE crm_suite_records SET data=d,updated_at=now() WHERE id=r.id;
 END LOOP;
END; $$;


ALTER FUNCTION "public"."crm_suite_advance"("p_location" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_suite_booking_event"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE t crm_threads%ROWTYPE; event text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM crm_evaluation_services WHERE location_id=NEW.location_id AND session_type_id=NEW.session_type_id) THEN RETURN NEW; END IF;
 FOR t IN SELECT * FROM crm_threads WHERE location_id=NEW.location_id AND
 (id=NEW.crm_prospect_id OR (kid_id IS NOT NULL AND kid_id=NEW.kid_id)) LOOP
  IF NEW.status IN ('confirmed','completed') THEN
   UPDATE crm_outbox SET status='suppressed',reason='Canonical booking stopped pending sales follow-up'
   WHERE thread_id=t.id AND location_id=NEW.location_id AND purpose='inquiry' AND status IN ('queued','held');
  END IF;
  event:=CASE WHEN NEW.status='completed' THEN 'attendance' WHEN NEW.status='confirmed' THEN 'booking' ELSE 'stage_changed' END;
  IF NEW.status='completed' THEN
   UPDATE crm_threads SET data=data||'{"stage":"Evaluated"}' WHERE id=t.id AND data->>'stage'<>'Enrolled';
  ELSIF NEW.status IN ('no_show','cancelled') THEN
   UPDATE crm_threads SET data=data||jsonb_build_object('stage','In follow-up','callback',
    jsonb_build_object('id',COALESCE(data->'callback'->>'id',gen_random_uuid()::text),'reason','Evaluation '||NEW.status||'; review and rebook',
    'question','Offer a new eligible opening','due',now(),'status','due','owner',COALESCE(data->>'owner','Staff queue')))
    WHERE id=t.id;
  END IF;
  UPDATE crm_suite_records SET data=data||jsonb_build_object('appointment_outcome',NEW.status,
   'next_action',CASE WHEN NEW.status IN ('no_show','cancelled') THEN 'Review evaluation outcome and rebook' ELSE 'Review next lifecycle step' END),
   updated_at=now() WHERE location_id=NEW.location_id AND kind='opportunity' AND data->>'thread_id'=t.id::text;
  IF TG_OP='INSERT' OR NEW.status IS DISTINCT FROM OLD.status OR NEW.scheduled_start IS DISTINCT FROM OLD.scheduled_start THEN
   PERFORM crm_suite_emit(NEW.location_id,event,t.id,'booking:'||NEW.id||':'||NEW.status||':'||NEW.scheduled_start);
  END IF;
 END LOOP;
 RETURN NEW;
END; $$;


ALTER FUNCTION "public"."crm_suite_booking_event"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_suite_booking_projection"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM crm_evaluation_services WHERE tenant_id=NEW.tenant_id
  AND location_id=NEW.location_id AND session_type_id=NEW.session_type_id) THEN RETURN NEW; END IF;
 UPDATE crm_threads SET data=jsonb_set(data,'{booking}',data->'booking'||jsonb_build_object(
  'status',NEW.status,'starts_at',NEW.scheduled_start,'ends_at',NEW.scheduled_end))
  ||jsonb_build_object('revision',(data->>'revision')::int+1)
 WHERE tenant_id=NEW.tenant_id AND location_id=NEW.location_id AND data->'booking'->>'id'=NEW.id::text
  AND (data->'booking'->>'status' IS DISTINCT FROM NEW.status
   OR data->'booking'->>'starts_at' IS DISTINCT FROM to_jsonb(NEW.scheduled_start)#>>'{}'
   OR data->'booking'->>'ends_at' IS DISTINCT FROM to_jsonb(NEW.scheduled_end)#>>'{}');
 RETURN NEW;
END; $$;


ALTER FUNCTION "public"."crm_suite_booking_projection"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_suite_command"("p_location" "uuid", "p_command" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $_$
#variable_conflict use_column
DECLARE l crm_locations%ROWTYPE; t crm_threads%ROWTYPE; r crm_suite_records%ROWTYPE; ref crm_suite_records%ROWTYPE;
 k text:=p_command->>'kind'; cmdkey text:=p_command->>'key'; id uuid; tid uuid; entity uuid; target uuid;
 d jsonb; x jsonb; rows jsonb; summary jsonb; steps jsonb; item jsonb; simulation jsonb:='[]';
 a crm_actions%ROWTYPE; manage boolean; corp boolean; v int; i int:=0; imported int:=0; dup int:=0; quarantined int:=0;
 reason text; stage text; labels jsonb; canonical text[]:=ARRAY['New inquiry','In follow-up','Evaluation booked','Evaluated','Decision pending','Enrolled','Lost'];
 included jsonb:='[]'; excluded jsonb:='[]'; seen text[]:='{}'; identity_key text;
 result jsonb:='{}'; input jsonb; saved boolean:=false;
  cursor_index int; visits jsonb; virtual_time timestamptz; step_data jsonb; step_id text; next_id text;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 manage:=crm_suite_manager(p_location); corp:=crm_suite_corporate(p_location);
 IF l.location_id IS NULL OR NOT (crm_can_access(l.tenant_id,p_location) OR corp) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 IF COALESCE(length(cmdkey),0) NOT BETWEEN 1 AND 180 OR octet_length(p_command::text)>524288 THEN RAISE EXCEPTION 'Bounded payload and stable action key required'; END IF;
 IF corp AND k NOT IN ('template_save','template_propose') THEN RAISE EXCEPTION 'Corporate template access does not grant private CRM actions'; END IF;
 IF k IN ('workflow_save','workflow_publish','workflow_pause','tag_define','tag_archive','template_save',
 'template_adopt','import_preview','import_apply','import_rollback','source_save','stage_config','suite_tick','mail_test','mail_ingest','tag_bulk_preview','tag_bulk_apply')
 AND NOT (manage OR (corp AND k='template_save')) THEN RAISE EXCEPTION 'Manager permission required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||l.tenant_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||p_location::text,0));
 SELECT * INTO a FROM crm_actions WHERE location_id=p_location AND key='suite:'||cmdkey;
 IF FOUND THEN
  IF a.payload<>p_command THEN RAISE EXCEPTION 'Action key reused with different arguments'; END IF;
  RETURN COALESCE(a.result,'{}');
 END IF;
 IF NULLIF(p_command->>'id','') IS NOT NULL THEN
  SELECT * INTO r FROM crm_suite_records WHERE id=(p_command->>'id')::uuid AND location_id=p_location;
  IF NOT FOUND THEN RAISE EXCEPTION 'Record not available in this location'; END IF;
 END IF;
 IF NULLIF(p_command->>'thread_id','') IS NOT NULL THEN
  SELECT * INTO t FROM crm_threads WHERE id=(p_command->>'thread_id')::uuid AND location_id=p_location FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Thread not available in this location'; END IF;
 END IF;
 CASE k
 WHEN 'assistant_suggest' THEN
  IF t.id IS NULL OR COALESCE(length(trim(p_command->>'text')),0) NOT BETWEEN 1 AND 1600 THEN RAISE EXCEPTION 'Thread and bounded suggestion required'; END IF;
  PERFORM crm_suite_record(p_location,'assistant_draft',cmdkey,jsonb_build_object('thread_id',t.id,'text',p_command->>'text',
   'version',l.workflow->'version','knowledge_version',l.workflow->'version','sources',jsonb_build_array('Approved location knowledge'),
   'generated_at',now(),'actor',auth.uid(),'reason','Human draft preserved; deliberate replacement required'));
 WHEN 'intake' THEN
  tid:=crm_suite_intake(p_location,p_command-ARRAY['kind','key']);
  PERFORM crm_suite_emit(p_location,'lead_created',tid,'lead:'||tid);
  result:=jsonb_build_object('thread_id',tid);
 WHEN 'move_stage' THEN
  stage:=p_command->>'stage';
  SELECT data->'labels' INTO labels FROM crm_suite_records WHERE location_id=p_location AND kind='stage' AND external_key='main';
  SELECT COALESCE((SELECT key FROM jsonb_each_text(COALESCE(labels,'{}')) WHERE value=stage),stage) INTO stage;
  IF t.id IS NULL OR stage NOT IN ('New inquiry','In follow-up','Evaluation booked','Evaluated','Decision pending','Enrolled','Lost')
   OR COALESCE(length(trim(p_command->>'reason')),0) NOT BETWEEN 1 AND 1000
   OR COALESCE(length(trim(p_command->>'next_action')),0) NOT BETWEEN 1 AND 200 THEN
   RAISE EXCEPTION 'Known stage, reason and next action required'; END IF;
  IF stage='Evaluation booked' AND NOT EXISTS(SELECT 1 FROM bookings WHERE location_id=p_location AND tenant_id=l.tenant_id
   AND (crm_prospect_id=t.id OR kid_id=t.kid_id) AND status='confirmed') THEN RAISE EXCEPTION 'Authoritative confirmed booking required'; END IF;
  IF stage IN ('Evaluated','Decision pending') AND NOT EXISTS(SELECT 1 FROM bookings WHERE location_id=p_location
   AND tenant_id=l.tenant_id AND (crm_prospect_id=t.id OR kid_id=t.kid_id) AND status='completed') THEN
   RAISE EXCEPTION 'Authoritative completed evaluation required; a stage edit cannot mark attendance'; END IF;
  IF stage='Enrolled' AND NOT EXISTS(SELECT 1 FROM memberships WHERE tenant_id=l.tenant_id AND kid_id=t.kid_id AND status='active') THEN
   RAISE EXCEPTION 'Verified native enrollment required; a stage edit cannot create membership'; END IF;
  IF NULLIF(p_command->>'owner','') IS NOT NULL AND NOT crm_pilot_operator_allowed((p_command->>'owner')::uuid,l.tenant_id,p_location)
   THEN RAISE EXCEPTION 'Assigned owner requires an eligible CRM capability and existing location grant'; END IF;
  UPDATE crm_threads SET data=data||jsonb_build_object('stage',stage,'owner',COALESCE(NULLIF(p_command->>'owner',''),data->>'owner',auth.uid()::text),
   'revision',(data->>'revision')::int+1,'events',(data->'events')||crm_event('stage','staff',
   'Stage: '||stage||'. Reason: '||(p_command->>'reason'),'audited display change; no enrollment or attendance mutation',l.connection='simulated'))
   WHERE crm_threads.id=t.id;
  SELECT * INTO ref FROM crm_suite_records WHERE location_id=p_location AND kind='opportunity' AND external_key=t.id::text;
  PERFORM crm_suite_record(p_location,'opportunity',t.id::text,COALESCE(ref.data,'{}')||jsonb_build_object(
   'thread_id',t.id,'next_action',p_command->>'next_action','due_at',NULLIF(p_command->>'due_at','')::timestamptz,'loss_reason',
   CASE WHEN stage='Lost' THEN p_command->>'reason' ELSE ref.data->>'loss_reason' END));
  PERFORM crm_suite_emit(p_location,'stage_changed',t.id,'stage:'||cmdkey);
 WHEN 'workflow_save' THEN
  IF p_command?'filters' AND (jsonb_typeof(p_command->'filters')<>'object' OR
   EXISTS(SELECT 1 FROM jsonb_object_keys(p_command->'filters') key WHERE key NOT IN ('source','program','stage'))) THEN RAISE EXCEPTION 'Unsupported workflow filter';END IF;
  IF r.id IS NOT NULL AND r.kind<>'workflow' THEN RAISE EXCEPTION 'Workflow required'; END IF;
  IF COALESCE(length(trim(p_command->>'name')),0) NOT BETWEEN 1 AND 120 OR COALESCE(p_command->>'trigger','') NOT IN
   ('lead_created','stage_changed','tag_changed','booking','attendance','enrollment') OR COALESCE(p_command->>'reentry','never') NOT IN ('never','after_exit') THEN
   RAISE EXCEPTION 'Name, supported trigger and explicit re-entry rule required'; END IF;
  PERFORM crm_suite_validate(p_command->'steps');
  IF COALESCE(p_command->>'authority','draft') NOT IN ('draft','delegated') OR
   (p_command->>'authority'='delegated' AND l.connection<>'simulated') THEN RAISE EXCEPTION 'Delegation is isolated staging only until separately approved'; END IF;
  v:=CASE WHEN r.id IS NULL THEN 1 WHEN r.data->>'status'='published' THEN (r.data->>'version')::int+1 ELSE (r.data->>'version')::int END;
  d:=COALESCE(r.data,'{}')||jsonb_build_object('name',trim(p_command->>'name'),'trigger',p_command->>'trigger',
   'steps',p_command->'steps','filters',COALESCE(p_command->'filters','{}'),'version',v,'status','draft','reentry',COALESCE(p_command->>'reentry','never'),
   'authority',COALESCE(p_command->>'authority','draft'),'approved_sms',COALESCE((p_command->>'approved_sms')::boolean,false),
   'intent',COALESCE(p_command->>'intent','campaign'),'pause_new',true,
   'pause_outbound',COALESCE((r.data->>'pause_outbound')::boolean,true),'published_steps',COALESCE(r.data->'published_steps','[]'));
  IF r.id IS NULL THEN id:=crm_suite_record(p_location,'workflow',gen_random_uuid()::text,d);
  ELSE UPDATE crm_suite_records SET data=d,updated_at=now() WHERE crm_suite_records.id=r.id; id:=r.id; END IF;
  result:=jsonb_build_object('id',id);
 WHEN 'workflow_publish' THEN
  IF r.kind IS DISTINCT FROM 'workflow' THEN RAISE EXCEPTION 'Workflow required'; END IF;
  IF r.data->>'status'='published' THEN RAISE EXCEPTION 'Save an edited draft before publishing another version'; END IF;
  PERFORM crm_suite_validate(r.data->'steps');
  identity_key:=md5(l.dispatch_policy::text);
  IF NOT EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id=p_location AND kind='policy' AND external_key=identity_key) THEN
   PERFORM crm_suite_record(p_location,'policy',identity_key,jsonb_build_object('version',
    (SELECT count(*)+1 FROM crm_suite_records WHERE location_id=p_location AND kind='policy'),'dispatch_policy',l.dispatch_policy,
    'captured_at',now(),'status','captured — not business approval','reason','Current dispatch rules remain authoritative; a snapshot does not approve live contact'));
  END IF;
  UPDATE crm_suite_records SET data=data||jsonb_build_object('published_steps',data->'steps','status','published',
   'pause_new',false,'pause_outbound',false,'published_at',now(),'published_by',auth.uid(),
   'policy_fingerprint',identity_key,'policy_at_publish',l.dispatch_policy,
   'history',COALESCE(data->'history','[]')||jsonb_build_array(jsonb_build_object('version',data->'version','steps',data->'steps',
    'trigger',data->'trigger','authority',data->'authority','actor',auth.uid(),'published_at',now()))),updated_at=now() WHERE crm_suite_records.id=r.id;
 WHEN 'workflow_pause' THEN
  IF r.kind IS DISTINCT FROM 'workflow' OR NOT (p_command ? 'pause_new' AND p_command ? 'pause_outbound') THEN RAISE EXCEPTION 'Workflow and both pause decisions required'; END IF;
  UPDATE crm_suite_records SET data=data||jsonb_build_object('pause_new',(p_command->>'pause_new')::boolean,
   'pause_outbound',(p_command->>'pause_outbound')::boolean),updated_at=now() WHERE crm_suite_records.id=r.id;
  IF (p_command->>'pause_outbound')::boolean THEN
   UPDATE crm_outbox SET status='suppressed',reason='Journey outbound paused; never auto-release old queue'
   WHERE location_id=p_location AND status IN ('queued','held') AND EXISTS (
    SELECT 1 FROM crm_suite_records runs WHERE runs.location_id=p_location AND crm_outbox.logical_key LIKE 'run:'||runs.id||':%'
    AND runs.kind='run' AND runs.data->>'workflow_id'=r.id::text);
  END IF;
 WHEN 'workflow_enroll' THEN
  result:=jsonb_build_object('run_id',crm_suite_enroll(p_location,r.id,t.id,'manual:'||cmdkey));
 WHEN 'run_resume','run_cancel' THEN
  IF r.kind IS DISTINCT FROM 'run' OR COALESCE(length(trim(p_command->>'reason')),0)=0 THEN RAISE EXCEPTION 'Run and explicit reason required'; END IF;
  SELECT * INTO t FROM crm_threads WHERE id=(r.data->>'thread_id')::uuid AND location_id=p_location;
  IF k='run_resume' AND (t.id IS NULL OR t.data->>'hold' IS NOT NULL OR r.data->>'status'<>'held') THEN RAISE EXCEPTION 'Clear an eligible human hold first; STOP cannot be resumed'; END IF;
  UPDATE crm_suite_records SET data=data||jsonb_build_object('status',CASE WHEN k='run_resume' THEN 'active' ELSE 'exited' END,
   'reason',p_command->>'reason','next_at',now()),updated_at=now() WHERE crm_suite_records.id=r.id;
  IF k='run_cancel' THEN UPDATE crm_outbox SET status='suppressed',reason='Staff cancelled pending workflow intent'
   WHERE location_id=p_location AND status IN ('queued','held') AND logical_key LIKE 'run:'||r.id||':%'; END IF;
 WHEN 'workflow_simulate' THEN
  IF r.kind IS DISTINCT FROM 'workflow' OR t.id IS NULL THEN RAISE EXCEPTION 'Workflow and sample recipient required'; END IF;
  PERFORM crm_suite_validate(r.data->'steps');cursor_index:=0;visits:='{}';virtual_time:=now();
  FOR i IN 1..120 LOOP
   item:=r.data->'steps'->cursor_index;IF item IS NULL THEN EXIT;END IF;
   step_id:=item->>'id';next_id:=NULL;
   IF COALESCE((visits->>step_id)::int,0)>=3 THEN simulation:=simulation||jsonb_build_array(jsonb_build_object('id',step_id,'type',item->>'type','result','Bounded loop: human review','at',virtual_time));EXIT;END IF;
   visits:=jsonb_set(visits,ARRAY[step_id],to_jsonb(COALESCE((visits->>step_id)::int,0)+1));
   reason:=CASE WHEN t.data->>'hold' IS NOT NULL THEN 'Skipped: '||(t.data->>'hold')
    WHEN item->>'type'='sms' AND NOT COALESCE((t.data->>'consent')::boolean,false) THEN 'Skipped: consent missing'
    WHEN item->>'type' IN ('sms','draft') THEN 'Draft wording: '||(item->>'text')
    WHEN item->>'type'='branch' THEN 'Sample field '||(item->>'field')||' = '||COALESCE(t.data->>(item->>'field'),'unknown')||'; inspect yes/no/unknown targets'
    WHEN item->>'type' IN ('wait','reply_or_timeout') THEN 'Relative wait: '||(item->>'minutes')||' minutes'
    ELSE 'Would execute '||(item->>'type') END;
   IF item->>'type'='wait' THEN virtual_time:=virtual_time+make_interval(mins=>(item->>'minutes')::int);
   ELSIF item->>'type'='reply_or_timeout' THEN
    IF COALESCE((p_command->>'sample_reply')::boolean,false) THEN next_id:=item->>'yes';reason:='Sample reply path';
    ELSE virtual_time:=virtual_time+make_interval(mins=>(item->>'minutes')::int);next_id:=item->>'no';reason:='Simulated timeout path';END IF;
   ELSIF item->>'type'='branch' THEN
    step_data:=t.data->(CASE WHEN item->>'field'='verified' THEN 'guardian_verified' ELSE item->>'field' END);
    next_id:=CASE WHEN step_data IS NULL OR step_data='null' THEN item->>'unknown' WHEN step_data=item->'equals' THEN item->>'yes' ELSE item->>'no' END;
    reason:=CASE WHEN step_data IS NULL OR step_data='null' THEN 'Explicit unknown-value path' ELSE 'Evaluated branch path' END;
   END IF;
   simulation:=simulation||jsonb_build_array(jsonb_build_object('id',step_id,'type',item->>'type','result',reason,'at',virtual_time,
    'facility_time',to_char(virtual_time AT TIME ZONE l.timezone,'YYYY-MM-DD HH24:MI'),
    'recipient_time',CASE WHEN EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=t.data->>'recipient_timezone') THEN to_char(virtual_time AT TIME ZONE (t.data->>'recipient_timezone'),'YYYY-MM-DD HH24:MI') ELSE 'unknown — outbound blocked' END));
   IF item->>'type'='exit' THEN EXIT;END IF;
   next_id:=COALESCE(next_id,item->>'next');
   IF next_id IS NULL THEN cursor_index:=cursor_index+1;
   ELSE SELECT ordinality::int-1 INTO cursor_index FROM jsonb_array_elements(r.data->'steps') WITH ORDINALITY WHERE value->>'id'=next_id;END IF;
  END LOOP;
  result:=jsonb_build_object('simulation',jsonb_build_object('steps',simulation,'recipient',t.data->>'parent',
   'facility_time',to_char(now() AT TIME ZONE l.timezone,'YYYY-MM-DD HH24:MI')||' '||l.timezone,
   'recipient_time',CASE WHEN t.data->>'recipient_timezone' IS NULL THEN 'Unknown — outbound blocked' ELSE
   to_char(now() AT TIME ZONE (t.data->>'recipient_timezone'),'YYYY-MM-DD HH24:MI')||' '||(t.data->>'recipient_timezone') END,'side_effects',false));
 WHEN 'tag_define' THEN
  IF COALESCE(length(trim(p_command->>'name')),0) NOT BETWEEN 1 AND 80 OR p_command->>'entity' NOT IN ('adult','athlete','family','opportunity') THEN RAISE EXCEPTION 'Tag name and entity scope required'; END IF;
  PERFORM crm_suite_record(p_location,'tag',lower(p_command->>'entity'||':'||trim(p_command->>'name')),
   jsonb_build_object('name',trim(p_command->>'name'),'entity',p_command->>'entity','archived',false,'status','active'));
 WHEN 'tag_apply' THEN
  SELECT * INTO ref FROM crm_suite_records WHERE id=(p_command->>'tag_id')::uuid AND location_id=p_location AND kind='tag';
  IF ref.id IS NULL OR COALESCE((ref.data->>'archived')::boolean,false) OR ref.data->>'entity' IS DISTINCT FROM p_command->>'entity_type'
   OR COALESCE(length(trim(p_command->>'reason')),0) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Active matching tag and application reason required'; END IF;
  entity:=crm_suite_entity(p_location,p_command->>'entity_type',(p_command->>'entity_id')::uuid);
  PERFORM crm_suite_record(p_location,'tagging',ref.id||':'||entity,jsonb_build_object('tag_id',ref.id,
   'entity_type',p_command->>'entity_type','entity_id',entity,'reason',p_command->>'reason','actor',auth.uid()));
  FOR t IN SELECT * FROM crm_threads WHERE location_id=p_location LOOP
   BEGIN target:=crm_suite_entity(p_location,p_command->>'entity_type',t.id); EXCEPTION WHEN raise_exception THEN target:=NULL; END;
   IF target=entity THEN PERFORM crm_suite_emit(p_location,'tag_changed',t.id,'tag:'||cmdkey); END IF;
  END LOOP;
 WHEN 'tag_remove' THEN
  IF r.kind IS DISTINCT FROM 'tagging' OR COALESCE(length(trim(p_command->>'reason')),0)=0 THEN RAISE EXCEPTION 'Tag application and removal reason required'; END IF;
  UPDATE crm_suite_records SET data=data||jsonb_build_object('removed',true,'removal_reason',p_command->>'reason','removed_by',auth.uid()),updated_at=now() WHERE crm_suite_records.id=r.id;
 WHEN 'tag_bulk_preview','tag_bulk_apply' THEN
  IF jsonb_typeof(p_command->'entity_ids')<>'array' OR jsonb_array_length(p_command->'entity_ids') NOT BETWEEN 1 AND 100
   OR COALESCE(length(trim(p_command->>'reason')),0)=0 THEN RAISE EXCEPTION '1–100 explicit entities and reason required'; END IF;
  SELECT * INTO ref FROM crm_suite_records WHERE id=(p_command->>'tag_id')::uuid AND kind='tag' AND location_id=p_location;
  IF ref.id IS NULL OR ref.data->>'entity'<>p_command->>'entity_type' OR COALESCE((ref.data->>'archived')::boolean,false) THEN RAISE EXCEPTION 'Active matching tag required'; END IF;
  IF k='tag_bulk_apply' THEN
   SELECT * INTO a FROM crm_actions WHERE location_id=p_location AND key='suite:'||(p_command->>'preview_key')
    AND actor=auth.uid() AND payload->>'kind'='tag_bulk_preview';
   IF a.key IS NULL OR (a.payload-ARRAY['kind','key']) IS DISTINCT FROM (p_command-ARRAY['kind','key','preview_key']) THEN RAISE EXCEPTION 'Review an identical bulk preview before applying'; END IF;
  END IF;
  rows:='[]';
  FOR item IN SELECT * FROM jsonb_array_elements(p_command->'entity_ids') LOOP
   entity:=crm_suite_entity(p_location,p_command->>'entity_type',(item#>>'{}')::uuid);
   IF entity::text=ANY(seen) THEN CONTINUE; END IF;
   seen:=array_append(seen,entity::text);
   rows:=rows||jsonb_build_array(jsonb_build_object('entity_id',entity,'status','eligible'));
   IF k='tag_bulk_apply' THEN
    PERFORM crm_suite_command(p_location,jsonb_build_object('kind','tag_apply','key',cmdkey||':'||entity,
     'tag_id',ref.id,'entity_type',p_command->>'entity_type','entity_id',item#>>'{}','reason',p_command->>'reason'));
   END IF;
  END LOOP;
  result:=jsonb_build_object('bulk_preview',jsonb_build_object('key',cmdkey,'rows',rows,'applied',k='tag_bulk_apply'));
 WHEN 'tag_archive' THEN
  IF r.kind IS DISTINCT FROM 'tag' THEN RAISE EXCEPTION 'Tag required'; END IF;
  IF EXISTS(SELECT 1 FROM crm_suite_records w, LATERAL jsonb_array_elements(
   COALESCE(w.data->'steps','[]')||COALESCE(w.data->'published_steps','[]')) s
   WHERE w.location_id=p_location AND w.kind='workflow' AND s->>'tag_id'=r.id::text) THEN
   RAISE EXCEPTION 'Tag is referenced by a workflow version; archive blocked'; END IF;
  IF EXISTS(SELECT 1 FROM crm_suite_records w, LATERAL jsonb_array_elements(w.data->'snapshot'->'published_steps') s
   WHERE w.location_id=p_location AND w.kind='run' AND w.data->>'status' IN ('active','waiting','held') AND s->>'tag_id'=r.id::text) THEN
   RAISE EXCEPTION 'Tag is referenced by a pinned running version'; END IF;
  UPDATE crm_suite_records SET data=data||'{"archived":true,"status":"archived"}',updated_at=now() WHERE crm_suite_records.id=r.id;
 WHEN 'audience_preview' THEN
  stage:=p_command->>'stage';
  SELECT data->'labels' INTO labels FROM crm_suite_records WHERE location_id=p_location AND kind='stage' AND external_key='main';
  SELECT COALESCE((SELECT key FROM jsonb_each_text(COALESCE(labels,'{}')) WHERE value=stage),stage) INTO stage;
  FOR t IN SELECT * FROM crm_threads WHERE location_id=p_location ORDER BY created_at NULLS LAST,id LOOP
   reason:=NULL;
   IF t.data->>'hold' IS NOT NULL THEN reason:='Hold: '||(t.data->>'hold');
   ELSIF NOT COALESCE((t.data->>'verified')::boolean,false) THEN reason:='Guardian unresolved';
   ELSIF NOT COALESCE((t.data->>'consent')::boolean,false) THEN reason:='No SMS permission';
   ELSIF NULLIF(stage,'') IS NOT NULL AND t.data->>'stage'<>stage THEN reason:='Stage excluded'; END IF;
   SELECT * INTO ref FROM crm_suite_records WHERE location_id=p_location AND kind='opportunity' AND external_key=t.id::text;
   IF reason IS NULL AND NULLIF(p_command->>'source','') IS NOT NULL AND COALESCE(ref.data->>'source','unknown')<>p_command->>'source' THEN reason:='Source excluded'; END IF;
   FOR item IN SELECT value FROM jsonb_array_elements(jsonb_build_array(p_command->>'include_tag',p_command->>'exclude_tag')) WITH ORDINALITY x(value,n) LOOP
    IF item<>'null'::jsonb AND item#>>'{}'<>'' THEN
     SELECT * INTO r FROM crm_suite_records WHERE id=(item#>>'{}')::uuid AND kind='tag' AND location_id=p_location;
     IF r.id IS NULL THEN RAISE EXCEPTION 'Audience tag unavailable'; END IF;
     BEGIN entity:=crm_suite_entity(p_location,r.data->>'entity',t.id); EXCEPTION WHEN raise_exception THEN entity:=NULL; END;
     saved:=EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id=p_location AND kind='tagging' AND data->>'tag_id'=r.id::text AND data->>'entity_id'=entity::text AND NOT COALESCE((data->>'removed')::boolean,false));
     IF item#>>'{}'=p_command->>'include_tag' AND NOT saved THEN reason:=COALESCE(reason,'Include tag missing'); END IF;
     IF item#>>'{}'=p_command->>'exclude_tag' AND saved THEN reason:=COALESCE(reason,'Excluded tag present'); END IF;
    END IF;
   END LOOP;
   identity_key:=COALESCE(t.family_id::text,t.id::text)||CASE WHEN p_command->>'intent'='appointment' THEN ':'||COALESCE(t.data->'booking'->>'id',t.id::text) ELSE '' END;
   IF reason IS NULL AND identity_key=ANY(seen) THEN reason:='Same household/campaign intent already included'; END IF;
   x:=jsonb_build_object('thread_id',t.id,'adult',t.data->>'parent','athlete',t.data->>'athlete','reason',COALESCE(reason,'Qualified; preview only, no outreach'));
   IF reason IS NULL THEN included:=included||jsonb_build_array(x);seen:=array_append(seen,identity_key);
   ELSE excluded:=excluded||jsonb_build_array(x); END IF;
  END LOOP;
  result:=jsonb_build_object('audience',jsonb_build_object('included',included,'excluded',excluded));
 WHEN 'template_save' THEN
  IF r.id IS NOT NULL AND r.kind<>'template' THEN RAISE EXCEPTION 'Template required'; END IF;
  IF COALESCE(length(trim(p_command->>'name')),0) NOT BETWEEN 1 AND 120 OR COALESCE(length(trim(p_command->>'wording')),0) NOT BETWEEN 1 AND 1600 THEN RAISE EXCEPTION 'Named draft wording required'; END IF;
  d:=jsonb_build_object('name',p_command->>'name','wording',p_command->>'wording',
   'version',COALESCE((r.data->>'version')::int,0)+1,'status','draft','origin_location',p_location,'actor',auth.uid(),
   'history',COALESCE(r.data->'history','[]')||CASE WHEN r.id IS NOT NULL THEN jsonb_build_array(r.data-ARRAY['history']) ELSE '[]'::jsonb END);
  IF r.id IS NULL THEN PERFORM crm_suite_record(p_location,'template',gen_random_uuid()::text,d);
  ELSE UPDATE crm_suite_records SET data=d,updated_at=now() WHERE crm_suite_records.id=r.id; END IF;
 WHEN 'template_propose' THEN
  IF r.kind IS DISTINCT FROM 'template' OR NOT (corp OR auth.jwt()->>'app_role'='owner') THEN RAISE EXCEPTION 'Corporate distribution permission required'; END IF;
  target:=(p_command->>'target_location')::uuid;
  IF NOT EXISTS(SELECT 1 FROM crm_locations WHERE location_id=target AND tenant_id=l.tenant_id) OR NOT
   (crm_suite_corporate(target) OR (auth.jwt()->>'app_role'='owner' AND crm_can_access(l.tenant_id,target))) THEN RAISE EXCEPTION 'Explicit target location distribution grant required'; END IF;
  PERFORM crm_suite_record(target,'proposal',r.id||':'||(r.data->>'version'),r.data||jsonb_build_object(
   'origin_id',r.id,'origin_location',p_location,'status','pending','previous_wording','Local published wording remains unchanged until adopted'));
 WHEN 'template_adopt' THEN
  IF r.kind IS DISTINCT FROM 'proposal' OR p_command->>'decision' NOT IN ('accept','decline') THEN RAISE EXCEPTION 'Proposal and adoption decision required'; END IF;
  IF r.data->>'status'<>'pending' THEN RAISE EXCEPTION 'Proposal already decided'; END IF;
  UPDATE crm_suite_records SET data=data||jsonb_build_object('status',p_command->>'decision','decided_by',auth.uid()),updated_at=now() WHERE crm_suite_records.id=r.id;
  IF p_command->>'decision'='accept' THEN PERFORM crm_suite_record(p_location,'template','adopted:'||r.id,
   r.data||jsonb_build_object('status','adopted draft','local_override',false,'reason','Adoption does not republish workflows or change pinned runs')); END IF;
 WHEN 'stage_config' THEN
  IF jsonb_typeof(p_command->'stages')<>'array' OR jsonb_array_length(p_command->'stages')<>7
   OR COALESCE(length(trim(p_command->>'reason')),0)=0 THEN RAISE EXCEPTION 'Stage list and reason required'; END IF;
  IF (SELECT count(DISTINCT trim(value)) FROM jsonb_array_elements_text(p_command->'stages'))<>7 OR
   EXISTS(SELECT 1 FROM jsonb_array_elements_text(p_command->'stages') WHERE length(trim(value)) NOT BETWEEN 1 AND 80) THEN RAISE EXCEPTION 'Seven distinct nonblank labels required'; END IF;
  SELECT jsonb_object_agg(canonical[n],label) INTO labels FROM jsonb_array_elements_text(p_command->'stages') WITH ORDINALITY x(label,n);
  IF EXISTS(SELECT 1 FROM jsonb_each_text(labels) WHERE value=ANY(canonical) AND value<>key) THEN RAISE EXCEPTION 'A canonical lifecycle name cannot label a different stage'; END IF;
  result:=jsonb_build_object('affected_records',(SELECT count(*) FROM crm_threads WHERE location_id=p_location),'mapping',labels,
   'preview',COALESCE((p_command->>'preview')::boolean,true),'preview_reason',p_command->>'reason','history_preserved',true);
  IF NOT COALESCE((p_command->>'preview')::boolean,true) THEN
   IF NOT EXISTS(SELECT 1 FROM crm_actions WHERE location_id=p_location AND actor=auth.uid() AND created_at>now()-interval '15 minutes'
    AND payload->>'kind'='stage_config' AND payload->>'preview'='true' AND payload->'stages'=p_command->'stages'
    AND payload->>'reason'=p_command->>'reason' AND result->'affected_records'=(SELECT to_jsonb(count(*)) FROM crm_threads WHERE location_id=p_location)) THEN
    RAISE EXCEPTION 'Preview this exact mapping, reason and affected cohort before applying'; END IF;
   SELECT * INTO ref FROM crm_suite_records WHERE location_id=p_location AND kind='stage' AND external_key='main';
   PERFORM crm_suite_record(p_location,'stage','main',jsonb_build_object('stages',p_command->'stages','labels',labels,'reason',p_command->>'reason',
    'history',COALESCE(ref.data->'history','[]')||jsonb_build_array(jsonb_build_object('labels',labels,'actor',auth.uid(),'at',now(),'reason',p_command->>'reason'))));
  END IF;
 WHEN 'source_save' THEN
  IF r.id IS NOT NULL AND r.kind<>'source' THEN RAISE EXCEPTION 'Source mapping required'; END IF;
  IF p_command->>'kind_of_source' IS NOT NULL THEN RAISE EXCEPTION 'Use source_kind'; END IF;
  IF COALESCE(p_command->>'source_kind',p_command->>'type','manual') NOT IN ('manual','native','meta') OR
   COALESCE(length(trim(p_command->>'name')),0) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'Known source kind and name required'; END IF;
  stage:=COALESCE(p_command->>'source_kind',p_command->>'type','manual');
  identity_key:=CASE WHEN stage='meta' THEN 'meta:'||COALESCE(p_command->>'page_id','')||':'||COALESCE(p_command->>'form_id','') ELSE lower(stage||':'||(p_command->>'name')) END;
  IF stage='meta' AND COALESCE((p_command->>'enabled')::boolean,false) AND EXISTS(SELECT 1 FROM crm_suite_records
   WHERE kind='source' AND external_key=identity_key AND location_id<>p_location AND COALESCE((data->>'enabled')::boolean,false)) THEN RAISE EXCEPTION 'Page/form is already mapped; explicit transfer required'; END IF;
  d:=COALESCE(r.data,'{}')||jsonb_build_object('name',p_command->>'name','kind',stage,'page_id',p_command->>'page_id','form_id',p_command->>'form_id',
   'enabled',COALESCE((p_command->>'enabled')::boolean,false),'status',CASE WHEN NOT COALESCE((p_command->>'enabled')::boolean,false) THEN 'disabled' WHEN stage='meta' THEN 'disconnected' ELSE 'ready' END,
   'reason',CASE WHEN stage='meta' THEN 'Mapping stored; approved Meta credential/test lead still required' ELSE 'Native intake available; no consent assumed' END);
  IF r.id IS NULL THEN PERFORM crm_suite_record(p_location,'source',identity_key,d);
  ELSE UPDATE crm_suite_records SET data=d,external_key=identity_key,updated_at=now() WHERE crm_suite_records.id=r.id; END IF;
 WHEN 'import_preview' THEN
  IF COALESCE(length(trim(p_command->>'batch_key')),0) NOT BETWEEN 1 AND 120 OR jsonb_typeof(p_command->'rows')<>'array'
   OR jsonb_array_length(p_command->'rows')>500 THEN RAISE EXCEPTION 'Named batch with at most 500 normalized export rows required'; END IF;
  SELECT * INTO ref FROM crm_suite_records WHERE location_id=p_location AND kind='import' AND external_key=p_command->>'batch_key';
  IF ref.id IS NOT NULL THEN
   IF ref.data->'input'<>p_command->'rows' THEN RAISE EXCEPTION 'Batch identifier already used for different export'; END IF;
   result:=jsonb_build_object('id',ref.id); -- never overwrite applied/rolled-back state on replay
  ELSE
   rows:='[]';
   FOR item IN SELECT * FROM jsonb_array_elements(p_command->'rows') LOOP
    reason:=NULL;
     IF COALESCE(item->>'source_id','')='' OR COALESCE(item->>'adult_name','')='' OR COALESCE(item->>'athlete_name','')='' OR
      COALESCE(item->>'phone','')!~'^\+[1-9][0-9]{7,14}$' OR COALESCE(item->>'age','')!~'^[0-9]{1,3}$' THEN reason:='quarantined: missing identity/source fields';
     ELSIF NOT (item->>'age')::int BETWEEN 1 AND 120 THEN reason:='quarantined: invalid age';
    ELSIF EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id=p_location AND kind='lead_event' AND external_key='ghl:'||(item->>'source_id')) THEN reason:='duplicate';
    ELSIF EXISTS(SELECT 1 FROM crm_threads WHERE location_id=p_location AND phone=item->>'phone') THEN reason:='quarantined: shared endpoint requires review';
    END IF;
    IF reason='duplicate' THEN dup:=dup+1; ELSIF reason IS NOT NULL THEN quarantined:=quarantined+1; END IF;
    rows:=rows||jsonb_build_array(item||jsonb_build_object('mapping',COALESCE(reason,'ready'),'source','ghl'));
   END LOOP;
   id:=crm_suite_record(p_location,'import',p_command->>'batch_key',jsonb_build_object('status','preview','input',p_command->'rows','rows',rows,
    'summary',jsonb_build_object('imported',0,'duplicate',dup,'quarantined',quarantined,'total',jsonb_array_length(rows)),
    'reason','Dry run only. Uncertain consent suppressed. Canonical bookings and memberships always win.',
    'unexportable_history','Only explicitly included exported history is retained; missing provider history is unavailable'));
   result:=jsonb_build_object('id',id);
  END IF;
 WHEN 'import_apply' THEN
  IF l.connection<>'simulated' THEN RAISE EXCEPTION 'Real-family import requires separately approved cutover; staging only'; END IF;
  IF r.kind IS DISTINCT FROM 'import' OR r.data->>'status' NOT IN ('preview','applied') THEN RAISE EXCEPTION 'Previewed staging batch required'; END IF;
  IF r.data->>'status'='preview' THEN
   rows:='[]';
   FOR item IN SELECT * FROM jsonb_array_elements(r.data->'rows') LOOP
    IF item->>'mapping'='ready' THEN
     input:=item-ARRAY['mapping','thread_id'];
     tid:=crm_suite_intake(p_location,input);
     UPDATE crm_threads SET data=data||jsonb_build_object('hold',CASE WHEN COALESCE((item->>'opt_out')::boolean,false) THEN 'STOP' ELSE 'import consent review' END,
      'consent',false,'nurture',(data->'nurture')||'{"status":"stopped","reason":"Import never enrolls a campaign"}',
      'events',(data->'events')||crm_event('import','staff','Authorized export source '||(item->>'source_id')||'; opt-out and unknown consent preserved.','imported; no outreach',true)) WHERE crm_threads.id=tid;
      PERFORM crm_suite_import_details(p_location,r.id,tid,item);
     item:=item||jsonb_build_object('thread_id',tid);imported:=imported+1;
    END IF;
    rows:=rows||jsonb_build_array(item);
   END LOOP;
   UPDATE crm_suite_records SET data=data||jsonb_build_object('status','applied','rows',rows,'summary',(data->'summary')||jsonb_build_object('imported',imported),
    'applied_by',auth.uid(),'applied_at',now()),updated_at=now() WHERE crm_suite_records.id=r.id;
  END IF;
 WHEN 'import_rollback' THEN
  IF l.connection<>'simulated' OR r.kind IS DISTINCT FROM 'import' OR r.data->>'status'<>'applied' THEN RAISE EXCEPTION 'Applied staging batch required'; END IF;
  FOR item IN SELECT * FROM jsonb_array_elements(r.data->'rows') LOOP
   IF item->>'thread_id' IS NOT NULL THEN
    UPDATE crm_threads SET data=data||jsonb_build_object('hold',CASE WHEN data->>'hold'='STOP' THEN 'STOP' ELSE 'rollback review' END,
     'nurture',(data->'nurture')||'{"status":"stopped","reason":"Rollback paused dispatch; preserve history and canonical bookings"}')
     WHERE crm_threads.id=(item->>'thread_id')::uuid AND location_id=p_location;
    UPDATE crm_outbox SET status='suppressed',reason='Import rollback' WHERE thread_id=(item->>'thread_id')::uuid AND location_id=p_location AND status IN ('queued','held');
   END IF;
  END LOOP;
  UPDATE crm_suite_records SET data=data||'{"status":"rolled back","reason":"History, STOP, source IDs and committed bookings retained; dispatch paused"}',updated_at=now() WHERE crm_suite_records.id=r.id;
 WHEN 'mail_test' THEN
  IF l.connection<>'simulated' THEN RAISE EXCEPTION 'Mailbox provider is unapproved; test adapter only in isolated staging'; END IF;
  PERFORM crm_suite_record(p_location,'mailbox','main',jsonb_build_object('status',CASE WHEN COALESCE((p_command->>'enabled')::boolean,false) THEN 'test-adapter' ELSE 'disconnected' END,
   'enabled',COALESCE((p_command->>'enabled')::boolean,false),'reason','No Gmail/OAuth mailbox connected; bulk email unavailable'));
 WHEN 'mail_ingest','mail_reply' THEN
  IF t.id IS NULL OR l.connection<>'simulated' OR NOT EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id=p_location AND kind='mailbox' AND data->>'status'='test-adapter') THEN RAISE EXCEPTION 'Scoped staging test mailbox required'; END IF;
   identity_key:=CASE WHEN k='mail_reply' THEN 'staff-reply:'||cmdkey ELSE p_command->>'provider_message_id' END;
   IF COALESCE(length(identity_key),0) NOT BETWEEN 1 AND 200 OR COALESCE(length(trim(p_command->>'text')),0) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'Bounded message and provider identity required'; END IF;
   IF k='mail_reply' AND NULLIF(p_command->>'reply_to','') IS NULL THEN RAISE EXCEPTION 'An exact private-thread reply reference is required';END IF;
  IF NULLIF(p_command->>'reply_to','') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id=p_location AND kind='email'
   AND data->>'provider_message_id'=p_command->>'reply_to' AND data->>'thread_id'=t.id::text) THEN RAISE EXCEPTION 'Reply reference must belong to this exact private thread'; END IF;
   SELECT * INTO ref FROM crm_suite_records WHERE location_id=p_location AND kind='email' AND external_key=identity_key;
   d:=jsonb_build_object('thread_id',t.id,'provider_message_id',identity_key,'subject',left(p_command->>'subject',200),
    'text',p_command->>'text','reply_to',NULLIF(p_command->>'reply_to',''),'direction',CASE WHEN k='mail_reply' THEN 'outbound' ELSE 'inbound' END,'status','simulated; not delivered');
  IF ref.id IS NOT NULL AND ref.data<>d THEN RAISE EXCEPTION 'Provider message identity collision'; END IF;
  IF ref.id IS NULL THEN
    PERFORM crm_suite_record(p_location,'email',identity_key,d);
   UPDATE crm_threads SET data=data||jsonb_build_object('events',(data->'events')||crm_event('email','staff',p_command->>'text','test-adapter only; no provider delivery',true),'revision',(data->>'revision')::int+1) WHERE crm_threads.id=t.id;
  END IF;
 WHEN 'task_resolve' THEN
  IF r.kind IS DISTINCT FROM 'import_task' OR COALESCE(length(trim(p_command->>'reason')),0)=0 THEN RAISE EXCEPTION 'Imported task and completion reason required';END IF;
  UPDATE crm_suite_records SET data=data||jsonb_build_object('status','complete','completed_by',auth.uid(),'completed_at',now(),'reason',p_command->>'reason')
   WHERE crm_suite_records.id=r.id;
  UPDATE crm_threads SET data=jsonb_set(data,'{callback,status}','"complete"') WHERE location_id=p_location AND id=(r.data->>'thread_id')::uuid AND data->'callback'->>'id'=r.id::text;
 WHEN 'suite_tick' THEN PERFORM crm_suite_advance(p_location);
 ELSE RAISE EXCEPTION 'Unsupported CRM suite action';
 END CASE;
 INSERT INTO crm_actions(tenant_id,location_id,key,payload,actor,result)
 VALUES(l.tenant_id,p_location,'suite:'||cmdkey,p_command,auth.uid(),result);
 IF k NOT IN ('workflow_simulate','audience_preview') THEN
  PERFORM crm_suite_record(p_location,'audit',cmdkey,jsonb_build_object('kind',k,'actor',auth.uid(),'at',now(),
   'record_id',COALESCE(id,r.id),'thread_id',COALESCE(tid,t.id),'reason',COALESCE(p_command->>'reason','Explicit staff action')));
 END IF;
 RETURN result;
END; $_$;


ALTER FUNCTION "public"."crm_suite_command"("p_location" "uuid", "p_command" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_suite_corporate"("p_location" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
 SELECT COALESCE(auth.jwt()->>'app_role' IN ('owner','admin','coach') AND EXISTS(
 SELECT 1 FROM crm_operators o JOIN staff_locations g ON g.user_id=o.user_id AND g.location_id=o.location_id
 WHERE o.user_id=auth.uid() AND o.location_id=p_location AND o.tenant_id=(auth.jwt()->>'tenant_id')::uuid AND o.access_role='corporate'),false);
$$;


ALTER FUNCTION "public"."crm_suite_corporate"("p_location" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_suite_emit"("p_location" "uuid", "p_event" "text", "p_thread" "uuid", "p_key" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE w crm_suite_records%ROWTYPE;
BEGIN
 FOR w IN SELECT * FROM crm_suite_records WHERE location_id=p_location AND kind='workflow'
  AND data->>'trigger'=p_event AND data->>'status'='published' AND NOT COALESCE((data->>'pause_new')::boolean,true) LOOP
  BEGIN
   PERFORM crm_suite_enroll(p_location,w.id,p_thread,p_key);
  EXCEPTION WHEN raise_exception THEN
   -- Explicit duplicate/re-entry suppression must not roll back a booking.
   PERFORM crm_suite_record(p_location,'audit','entry:'||w.id||':'||p_key,
    jsonb_build_object('kind','entry excluded','workflow_id',w.id,'thread_id',p_thread,'reason',SQLERRM));
  END;
 END LOOP;
END; $$;


ALTER FUNCTION "public"."crm_suite_emit"("p_location" "uuid", "p_event" "text", "p_thread" "uuid", "p_key" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_suite_enroll"("p_location" "uuid", "p_workflow" "uuid", "p_thread" "uuid", "p_event" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE w crm_suite_records%ROWTYPE; t crm_threads%ROWTYPE; rid uuid; identity_key text; filters jsonb; op jsonb;
BEGIN
 SELECT * INTO w FROM crm_suite_records WHERE id=p_workflow AND location_id=p_location AND kind='workflow';
 SELECT * INTO t FROM crm_threads WHERE id=p_thread AND location_id=p_location;
 IF w.id IS NULL OR t.id IS NULL THEN RAISE EXCEPTION 'Workflow or thread not available in this location'; END IF;
 filters:=COALESCE(w.data->'filters','{}');
 SELECT data INTO op FROM crm_suite_records WHERE location_id=p_location AND kind='opportunity' AND external_key=t.id::text;
 IF (NULLIF(filters->>'source','') IS NOT NULL AND COALESCE(op->>'source','')<>filters->>'source') OR
  (NULLIF(filters->>'program','') IS NOT NULL AND COALESCE(op->>'program','')<>filters->>'program') OR
  (NULLIF(filters->>'stage','') IS NOT NULL AND t.data->>'stage'<>filters->>'stage') THEN RAISE EXCEPTION 'Workflow filter excluded this opportunity';END IF;
 IF w.data->>'status'<>'published' OR COALESCE((w.data->>'pause_new')::boolean,true) THEN RAISE EXCEPTION 'Workflow is not accepting new entries'; END IF;
 IF COALESCE(w.data->>'reentry','never')='never' AND EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id=p_location
  AND kind='run' AND data->>'workflow_id'=w.id::text AND data->>'thread_id'=t.id::text) THEN
  RAISE EXCEPTION 'Re-entry disabled for this workflow'; END IF;
 IF EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id=p_location AND kind='run'
  AND data->>'workflow_id'=w.id::text AND data->>'thread_id'=t.id::text AND data->>'status' IN ('active','waiting','held')) THEN
  RAISE EXCEPTION 'An active enrollment already exists'; END IF;
 identity_key:=w.id::text||':'||COALESCE(t.family_id::text,t.phone)||':'||
  CASE WHEN w.data->>'intent'='appointment' THEN COALESCE(t.data->'booking'->>'id',t.id::text) ELSE 'campaign' END;
 IF EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id=p_location AND kind='run' AND (external_key=identity_key OR data->>'intent_scope'=identity_key)
  AND (data->>'status' IN ('active','waiting','held') OR w.data->>'reentry'='never')) THEN RAISE EXCEPTION 'Household already entered this campaign intent'; END IF;
 rid:=crm_suite_record(p_location,'run',identity_key||CASE WHEN w.data->>'reentry'='after_exit' THEN ':'||p_event ELSE '' END,
 jsonb_build_object('intent_scope',identity_key,'workflow_id',w.id,'version',w.data->'version',
  'thread_id',t.id,'status','active','cursor',0,'next_at',now(),'entered_at',now(),'event',p_event,
  'entry_booking_id',t.data->'booking'->>'id','snapshot',w.data,'history','[]'::jsonb,'visits','{}'::jsonb));
 RETURN rid;
END; $$;


ALTER FUNCTION "public"."crm_suite_enroll"("p_location" "uuid", "p_workflow" "uuid", "p_thread" "uuid", "p_event" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_suite_enrollment_event"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE t crm_threads%ROWTYPE;
BEGIN
 IF NEW.status<>'active' THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND OLD.status='active' THEN RETURN NEW; END IF;
 FOR t IN SELECT * FROM crm_threads WHERE tenant_id=NEW.tenant_id AND kid_id=NEW.kid_id LOOP
  UPDATE crm_threads SET data=data||jsonb_build_object('stage','Enrolled','revision',(data->>'revision')::int+1,
   'events',(data->'events')||crm_event('enrollment','native','Native active membership verified. No CRM stage edit or payment action created this membership.','verified',false)) WHERE id=t.id;
  PERFORM crm_suite_emit(t.location_id,'enrollment',t.id,'membership:'||NEW.id||':active');
 END LOOP;
 RETURN NEW;
END; $$;


ALTER FUNCTION "public"."crm_suite_enrollment_event"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_suite_entity"("p_location" "uuid", "p_type" "text", "p_id" "uuid") RETURNS "uuid"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE t crm_threads%ROWTYPE; result uuid;
BEGIN
 SELECT * INTO t FROM crm_threads WHERE location_id=p_location AND (id=p_id OR kid_id=p_id OR family_id=p_id) ORDER BY id LIMIT 1;
 IF t.id IS NULL THEN RAISE EXCEPTION 'Entity is not available in this location'; END IF;
 CASE p_type WHEN 'opportunity' THEN result:=t.id;
 WHEN 'adult' THEN SELECT COALESCE(parent_user_id,t.id) INTO result FROM families WHERE id=t.family_id; result:=COALESCE(result,t.id);
 WHEN 'athlete' THEN result:=COALESCE(t.kid_id,t.id);
 WHEN 'family' THEN result:=t.family_id; IF result IS NULL THEN RAISE EXCEPTION 'Verified canonical family required'; END IF;
 ELSE RAISE EXCEPTION 'Unknown tag entity'; END CASE;
 RETURN result;
END; $$;


ALTER FUNCTION "public"."crm_suite_entity"("p_location" "uuid", "p_type" "text", "p_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_suite_execute"("p_location" "uuid", "p_command" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE extra jsonb;
BEGIN
 extra:=crm_suite_command(p_location,p_command);
 RETURN crm_suite_snapshot(p_location)||extra;
END; $$;


ALTER FUNCTION "public"."crm_suite_execute"("p_location" "uuid", "p_command" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_suite_import_details"("p_location" "uuid", "p_batch" "uuid", "p_thread" "uuid", "p_raw" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $_$
DECLARE t crm_threads%ROWTYPE; part jsonb; item jsonb; field text; idx int; body text; tag_id uuid;
 task_id uuid; due_at timestamptz; canonical_owner uuid; events jsonb;
BEGIN
 SELECT * INTO t FROM crm_threads WHERE id=p_thread AND location_id=p_location;
 IF t.id IS NULL OR NOT crm_suite_manager(p_location) THEN RAISE EXCEPTION 'Authorized import manager required';END IF;
 SELECT COALESCE(data->'events','[]') INTO events FROM crm_threads WHERE id=p_thread;
 FOREACH field IN ARRAY ARRAY['notes','messages','history'] LOOP
  idx:=0;
  FOR item IN SELECT value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_raw->field)='array' THEN p_raw->field ELSE '[]' END) LOOP
   idx:=idx+1;IF idx>100 THEN EXIT;END IF;
   body:=CASE WHEN jsonb_typeof(item)='string' THEN item#>>'{}' ELSE COALESCE(item->>'text',item->>'body') END;
   IF NULLIF(body,'') IS NULL THEN CONTINUE;END IF;
   events:=events||crm_event(CASE WHEN field='notes' THEN 'private note' ELSE 'historical message' END,'import',body,
    'Imported historical evidence, not new delivery. Original timestamp: '||COALESCE(item->>'at',item->>'timestamp','unavailable')||
    '. Original author: '||COALESCE(item->>'author','unavailable'),true);
  END LOOP;
 END LOOP;
 UPDATE crm_threads SET data=data||jsonb_build_object('events',events,'import_origin',jsonb_build_object('batch',p_batch,'external_contact_id',p_raw->'external_contact_id',
  'external_relationships',p_raw->'relationships','external_opportunity_id',p_raw->'external_opportunity_id',
  'original_stage',p_raw->'stage','original_created_at',p_raw->'created_at','consent_evidence',p_raw->'consent_evidence',
  'external_booking_references',COALESCE(p_raw->'appointments',p_raw->'external_booking_id'),'external_owner',COALESCE(p_raw->'owner_user_id',p_raw->'owner'),
  'history_limit','First 100 notes/messages/history per category displayed; full authorized export remains in immutable batch')) WHERE id=p_thread;
 IF COALESCE(p_raw->>'owner_user_id','')~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
  canonical_owner:=(p_raw->>'owner_user_id')::uuid;
  IF crm_pilot_operator_allowed(canonical_owner,t.tenant_id,p_location) THEN
   UPDATE crm_threads SET data=data||jsonb_build_object('owner',canonical_owner::text) WHERE id=p_thread;
  ELSE
   PERFORM crm_suite_record(p_location,'match','import-owner:'||p_batch||':'||p_thread,jsonb_build_object('status','unresolved',
    'thread_id',p_thread,'reason','Export owner has no canonical CRM/location grant; native ownership not changed','next_action','Manager maps owner explicitly'));
   canonical_owner:=NULL;
  END IF;
 ELSIF COALESCE(p_raw->>'owner_user_id',p_raw->>'owner','')<>'' THEN
  PERFORM crm_suite_record(p_location,'match','import-owner:'||p_batch||':'||p_thread,jsonb_build_object('status','unresolved',
   'thread_id',p_thread,'reason','Export owner requires explicit native mapping; native ownership not changed','next_action','Manager maps owner explicitly'));
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_raw->'tags')='array' THEN p_raw->'tags' ELSE '[]' END) LOOP
  body:=CASE WHEN jsonb_typeof(item)='string' THEN item#>>'{}' ELSE item->>'name' END;
  IF COALESCE(length(trim(body)),0) NOT BETWEEN 1 AND 80 THEN CONTINUE;END IF;
   SELECT id INTO tag_id FROM crm_suite_records WHERE location_id=p_location AND kind='tag' AND external_key='ghl:opportunity:'||lower(body);
   IF tag_id IS NULL THEN
    tag_id:=crm_suite_record(p_location,'tag','ghl:opportunity:'||lower(body),jsonb_build_object('name',body,'entity','opportunity',
     'archived',false,'source','ghl','status','active'));
   ELSIF EXISTS(SELECT 1 FROM crm_suite_records WHERE id=tag_id AND COALESCE((data->>'archived')::boolean,false)) THEN
    PERFORM crm_suite_record(p_location,'match','import-tag:'||p_batch||':'||p_thread||':'||tag_id,jsonb_build_object('status','unresolved',
     'thread_id',p_thread,'reason','Archived native tag not reapplied or reactivated by import','next_action','Manager reviews historical label'));
    CONTINUE;
   END IF;
  PERFORM crm_suite_record(p_location,'tagging',tag_id||':'||p_thread,jsonb_build_object('tag_id',tag_id,'entity_type','opportunity',
   'entity_id',p_thread,'thread_id',p_thread,'reason','Imported label only; never consent or automatic campaign entry','batch',p_batch));
 END LOOP;
 idx:=0;
 FOR item IN SELECT value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_raw->'tasks')='array' THEN p_raw->'tasks' ELSE '[]' END) LOOP
  idx:=idx+1;IF idx>100 THEN EXIT;END IF;due_at:=NULL;
  BEGIN due_at:=(item->>'due_at')::timestamptz;EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN due_at:=NULL;END;
  task_id:=crm_suite_record(p_location,'import_task','ghl-task:'||(p_raw->>'source_id')||':'||COALESCE(item->>'id',idx::text),
   jsonb_build_object('thread_id',p_thread,'source_id',p_raw->>'source_id','batch',p_batch,'owner',COALESCE(canonical_owner::text,t.data->>'owner'),
    'next_action',COALESCE(item->>'text',item->>'title','Review imported task'),'due_at',due_at,'original_due_at',item->>'due_at',
    'status',CASE WHEN item->>'status'='complete' THEN 'complete' ELSE 'open' END,'checked_at',now(),'raw',item));
  IF due_at IS NOT NULL AND item->>'status' IS DISTINCT FROM 'complete' AND
    (t.data->'callback'='null' OR due_at<COALESCE((t.data->'callback'->>'due')::timestamptz,'infinity')) THEN
   UPDATE crm_threads SET data=data||jsonb_build_object('callback',jsonb_build_object('id',task_id,'reason',COALESCE(item->>'text',item->>'title','Imported task'),
    'question','Historical task; no implied permission to contact','due',due_at,'status','due','owner',data->>'owner')) WHERE id=p_thread RETURNING * INTO t;
  END IF;
 END LOOP;
 UPDATE crm_suite_records SET data=data||jsonb_build_object('original_stage',p_raw->'stage','external_relationships',p_raw->'relationships',
  'external_booking_references',COALESCE(p_raw->'appointments',p_raw->'external_booking_id'),'consent_evidence',p_raw->'consent_evidence')
 WHERE location_id=p_location AND kind='opportunity' AND external_key=p_thread::text;
END; $_$;


ALTER FUNCTION "public"."crm_suite_import_details"("p_location" "uuid", "p_batch" "uuid", "p_thread" "uuid", "p_raw" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_suite_intake"("p_location" "uuid", "p_data" "jsonb") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $_$
DECLARE l crm_locations%ROWTYPE; existing crm_suite_records%ROWTYPE; tid uuid; shared boolean;
 sid text:=p_data->>'source_id'; source text:=COALESCE(NULLIF(p_data->>'source',''),'manual');
 adult text:=trim(p_data->>'adult_name'); athlete text:=trim(p_data->>'athlete_name'); v_phone text:=p_data->>'phone';
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 IF NOT COALESCE(crm_can_access(l.tenant_id,p_location),false) AND auth.jwt()->>'role' IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 IF COALESCE(length(adult),0) NOT BETWEEN 1 AND 120 OR COALESCE(length(athlete),0) NOT BETWEEN 1 AND 120
 OR COALESCE(v_phone,'')!~'^\+[1-9][0-9]{7,14}$' OR COALESCE(length(sid),0) NOT BETWEEN 1 AND 180
 OR COALESCE((p_data->>'age')::int,0) NOT BETWEEN 1 AND 120 OR length(source)>80
 THEN RAISE EXCEPTION 'Adult, athlete, age, E.164 phone and stable source ID required'; END IF;
 SELECT * INTO existing FROM crm_suite_records WHERE location_id=p_location AND kind='lead_event' AND external_key=source||':'||sid;
 IF FOUND THEN
  IF existing.data->'input' IS DISTINCT FROM p_data THEN RAISE EXCEPTION 'Source event reused with different fields'; END IF;
  RETURN (existing.data->>'thread_id')::uuid;
 END IF;
 shared:=EXISTS(SELECT 1 FROM crm_threads WHERE location_id=p_location AND phone=v_phone);
 INSERT INTO crm_threads(tenant_id,location_id,phone,data) VALUES(l.tenant_id,p_location,v_phone,
 jsonb_build_object('parent',adult,'athlete',athlete,'age',(p_data->>'age')::int,'stage','New inquiry',
 'revision',0,'hold',CASE WHEN shared THEN 'identity review' ELSE NULL END,'consent',false,'voice_consent',false,
 'verified',false,'owner',auth.uid(),'sms_draft','','note_draft','','selection',NULL,'booking',NULL,'callback',
 jsonb_build_object('id',gen_random_uuid(),'reason','Review new inquiry; consent not assumed','question','Verify guardian and athlete',
 'due',now()+interval '1 hour','status','due','owner',auth.uid()),'offered','[]'::jsonb,
 'recipient_timezone',NULL,'events',jsonb_build_array(crm_event('intake','staff','Inquiry recorded from '||source||'; guardian and channel consent require verification.','internal only',l.connection='simulated')),
 'nurture',jsonb_build_object('status','review','reason','Missing consent permits an internal task, not outreach',
 'version',l.workflow->'version','wording',l.workflow->>'wording','due',now()+interval '1 hour'))) RETURNING id INTO tid;
 PERFORM crm_suite_record(p_location,'lead_event',source||':'||sid,jsonb_build_object('input',p_data,'thread_id',tid,'source',source,'source_id',sid));
 PERFORM crm_suite_record(p_location,'opportunity',tid::text,jsonb_build_object('thread_id',tid,'source',source,
 'program',left(COALESCE(NULLIF(p_data->>'program',''),'Evaluation'),100),'next_action','Verify guardian and contact permission',
 'due_at',now()+interval '1 hour','original_at',COALESCE(p_data->>'original_at',now()::text),'appointment_outcome','awaiting reconciliation'));
 IF shared THEN
  PERFORM crm_suite_record(p_location,'match',tid::text,jsonb_build_object('thread_id',tid,'status','unresolved',
  'reason','Shared endpoint: do not merge guardians or disclose another private conversation','next_action','Verify adult and canonical family/athlete links'));
 END IF;
 RETURN tid;
END; $_$;


ALTER FUNCTION "public"."crm_suite_intake"("p_location" "uuid", "p_data" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_suite_manager"("p_location" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT crm_can_access((auth.jwt()->>'tenant_id')::uuid, p_location) AND (
    auth.jwt()->>'app_role' IN ('owner', 'super_admin')
    OR EXISTS (
      SELECT 1 FROM crm_operators
      WHERE user_id = auth.uid() AND location_id = p_location AND access_role = 'manager'
    )
  );
$$;


ALTER FUNCTION "public"."crm_suite_manager"("p_location" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_suite_record"("p_location" "uuid", "p_kind" "text", "p_key" "text", "p_data" "jsonb") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE result uuid;
BEGIN
 INSERT INTO crm_suite_records(tenant_id,location_id,kind,external_key,data)
 SELECT tenant_id,p_location,p_kind,p_key,p_data FROM crm_locations WHERE location_id=p_location
 ON CONFLICT(location_id,kind,external_key) DO UPDATE SET data=EXCLUDED.data,updated_at=now() RETURNING id INTO result;
 RETURN result;
END; $$;


ALTER FUNCTION "public"."crm_suite_record"("p_location" "uuid", "p_kind" "text", "p_key" "text", "p_data" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_suite_reports"("p_location" "uuid", "p_filter" "jsonb" DEFAULT '{}'::"jsonb") RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
 WITH config AS (SELECT timezone FROM crm_locations WHERE location_id=p_location),
 cohort AS (
  SELECT t.*,r.data AS opportunity FROM crm_threads t LEFT JOIN crm_suite_records r ON
   r.location_id=p_location AND r.kind='opportunity' AND r.external_key=t.id::text
  WHERE t.location_id=p_location AND t.created_at IS NOT NULL
  AND (NULLIF(p_filter->>'date_from','') IS NULL OR (t.created_at AT TIME ZONE (SELECT timezone FROM config))::date >= (p_filter->>'date_from')::date)
  AND (NULLIF(p_filter->>'date_to','') IS NULL OR (t.created_at AT TIME ZONE (SELECT timezone FROM config))::date <= (p_filter->>'date_to')::date)
  AND (NULLIF(p_filter->>'source','') IS NULL OR r.data->>'source'=p_filter->>'source')
 ), observations AS (
  SELECT c.*,EXISTS(SELECT 1 FROM memberships m WHERE m.tenant_id=c.tenant_id AND m.kid_id=c.kid_id AND m.status='active') AS enrolled,
  EXISTS(SELECT 1 FROM bookings b WHERE b.location_id=p_location AND b.tenant_id=c.tenant_id AND
   (b.crm_prospect_id=c.id OR b.kid_id=c.kid_id) AND b.status='completed') AS attended,
  EXISTS(SELECT 1 FROM bookings b WHERE b.location_id=p_location AND b.tenant_id=c.tenant_id AND
   (b.crm_prospect_id=c.id OR b.kid_id=c.kid_id) AND b.status='no_show') AS no_show,
  (SELECT min((e->>'at')::timestamptz) FROM jsonb_array_elements(c.data->'events') e
   WHERE e->>'author'='staff' AND e->>'kind'='parent SMS' AND (e->>'at')::timestamptz>=c.created_at) AS first_response
  FROM cohort c
 ), measurements AS (
 SELECT 'leads' AS key,'Sourced leads' AS label,count(*)::numeric AS value,count(*)::numeric AS denominator,
  'One persisted inquiry per distinct source event; source replay creates no new inquiry.' AS definition,
  'Legacy inquiries without a known creation time are excluded, never assigned an invented historical time.' AS exclusions,
  COALESCE(jsonb_agg(id),'[]') AS rows,'inquiries' AS unit FROM observations
 UNION ALL SELECT 'first_response','First human response',avg(extract(epoch FROM first_response-created_at)),count(first_response),
  'Mean seconds from lead creation to first recorded manual staff SMS intent in this cohort; not proof of provider delivery.',
  'No-response, assistant-only and unknown-history inquiries excluded from mean.',COALESCE(jsonb_agg(id) FILTER(WHERE first_response IS NOT NULL),'[]'),'seconds' FROM observations
 UNION ALL SELECT 'queue_age','Open queue age',avg(extract(epoch FROM now()-created_at)) FILTER(WHERE data->>'stage' NOT IN ('Enrolled','Lost')),
  count(*) FILTER(WHERE data->>'stage' NOT IN ('Enrolled','Lost')),'Mean age of currently open cohort inquiries at this cutoff.',
  'Won/lost and unknown creation times excluded.',COALESCE(jsonb_agg(id) FILTER(WHERE data->>'stage' NOT IN ('Enrolled','Lost')),'[]'),'seconds' FROM observations
 UNION ALL SELECT 'booked','Evaluations booked',count(*) FILTER(WHERE data->'booking'->>'status' IN ('confirmed','completed')),count(*),
  'Cohort inquiries with a currently linked confirmed/completed canonical evaluation.','Cancelled/no-show excluded from booked; historical outcomes reported separately.',
  COALESCE(jsonb_agg(id) FILTER(WHERE data->'booking'->>'status' IN ('confirmed','completed')),'[]'),'inquiries' FROM observations
 UNION ALL SELECT 'attended','Evaluations attended',count(*) FILTER(WHERE attended),count(*),'Cohort inquiries with a native completed evaluation.',
  'No display-stage inference.',COALESCE(jsonb_agg(id) FILTER(WHERE attended),'[]'),'inquiries' FROM observations
 UNION ALL SELECT 'no_show','Evaluations no-show',count(*) FILTER(WHERE no_show),count(*),'Cohort inquiries with a native no-show evaluation; rebooking does not erase that evidence.',
  'Not inferred from a missed phone call.',COALESCE(jsonb_agg(id) FILTER(WHERE no_show),'[]'),'inquiries' FROM observations
 UNION ALL SELECT 'enrolled','Verified enrollments',count(*) FILTER(WHERE enrolled),count(*),'Cohort inquiries explicitly linked to a canonical athlete with an active membership at this cutoff.',
  'Stage-only wins and unresolved athlete links excluded.',COALESCE(jsonb_agg(id) FILTER(WHERE enrolled),'[]'),'inquiries' FROM observations
 UNION ALL SELECT 'conversion','Verified enrollment conversion',round(100.0*count(*) FILTER(WHERE enrolled)/NULLIF(count(*),0),2),count(*),
  'Verified enrollment inquiries divided by sourced inquiries in the same creation cohort.','Unavailable for an empty cohort.',COALESCE(jsonb_agg(id) FILTER(WHERE enrolled),'[]'),'percent' FROM observations
 UNION ALL SELECT 'lost','Lost opportunities',count(*) FILTER(WHERE data->>'stage'='Lost'),count(*),'Reasoned staff closures in the creation cohort.',
  'Loss reason and movement history remain on the native thread.',COALESCE(jsonb_agg(id) FILTER(WHERE data->>'stage'='Lost'),'[]'),'inquiries' FROM observations
 UNION ALL SELECT 'source:'||COALESCE(opportunity->>'source','unknown'),'Leads · '||COALESCE(opportunity->>'source','unknown'),count(*),count(*),
  'Distinct recorded source events in this creation cohort.','No phone-based deduplication of different guardians.',jsonb_agg(id),'inquiries' FROM observations GROUP BY opportunity->>'source'
 UNION ALL SELECT 'dispatch:'||o.status,'Dispatch · '||o.status,count(*),count(*),
  'Current durable dispatch state for this lead cohort. Accepted is not delivered; simulated evidence is not provider verification.',
  'Created-cohort view, including late receipts as of the current cutoff; not a send-date cohort.',jsonb_agg(DISTINCT o.thread_id),'dispatches'
  FROM crm_outbox o JOIN cohort c ON c.id=o.thread_id WHERE o.location_id=p_location GROUP BY o.status
 UNION ALL SELECT 'runs:'||(r.data->>'status'),'Workflow runs · '||(r.data->>'status'),count(*),count(*),
  'Pinned workflow enrollments for inquiries in the selected creation cohort.','One entry per permitted entity/intent; skipped entries remain in recovery evidence.',
  jsonb_agg(DISTINCT r.data->>'thread_id'),'runs' FROM crm_suite_records r JOIN cohort c ON c.id::text=r.data->>'thread_id'
  WHERE r.location_id=p_location AND r.kind='run' GROUP BY r.data->>'status'
 ) SELECT COALESCE(jsonb_agg(to_jsonb(measurements)),'[]') FROM measurements;
$$;


ALTER FUNCTION "public"."crm_suite_reports"("p_location" "uuid", "p_filter" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_suite_snapshot"("p_location" "uuid", "p_filter" "jsonb" DEFAULT '{}'::"jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE l crm_locations%ROWTYPE; corp boolean; manage boolean; opps jsonb; records jsonb; workflows jsonb;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 corp:=crm_suite_corporate(p_location); manage:=crm_suite_manager(p_location);
 IF l.location_id IS NULL OR NOT (crm_can_access(l.tenant_id,p_location) OR corp) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC),'[]') INTO records FROM crm_suite_records r
  WHERE location_id=p_location AND (NOT corp OR kind IN ('template','proposal'));
 IF corp THEN opps:='[]';workflows:='[]';
 ELSE
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id',t.id,'thread_id',t.id,'adult',t.data->>'parent',
   'athlete',t.data->>'athlete','phone',t.phone,'program',COALESCE(r.data->>'program','Evaluation'),
   'source',COALESCE(r.data->>'source','legacy — source unknown'),'stage',COALESCE((SELECT data->'labels'->>(t.data->>'stage')
    FROM crm_suite_records WHERE location_id=p_location AND kind='stage' AND external_key='main'),t.data->>'stage'),'owner',t.data->>'owner',
   'next_action',COALESCE(r.data->>'next_action',t.data->'callback'->>'reason','Review inquiry'),
   'due_at',COALESCE(r.data->>'due_at',t.data->'callback'->>'due'),'booking_id',t.data->'booking'->>'id',
   'appointment_outcome',COALESCE(r.data->>'appointment_outcome',t.data->'booking'->>'status','awaiting reconciliation'),
   'enrollment_id',(SELECT id FROM memberships WHERE kid_id=t.kid_id AND tenant_id=l.tenant_id AND status='active' LIMIT 1),
   'reconciliation',CASE WHEN t.kid_id IS NULL THEN 'No verified native athlete/enrollment link' ELSE 'Native identity linked; evidence required for lifecycle outcomes' END)
   ORDER BY t.created_at NULLS LAST,t.id),'[]') INTO opps FROM crm_threads t LEFT JOIN crm_suite_records r
   ON r.location_id=p_location AND r.kind='opportunity' AND r.external_key=t.id::text WHERE t.location_id=p_location;
  SELECT COALESCE(jsonb_agg(data||jsonb_build_object('id',id) ORDER BY created_at),'[]') INTO workflows
   FROM crm_suite_records WHERE location_id=p_location AND kind='workflow';
 END IF;
 RETURN jsonb_build_object('capabilities',jsonb_build_object('manage',manage,'corporate',corp,'export',manage AND EXISTS(
  SELECT 1 FROM crm_operators WHERE user_id=auth.uid() AND location_id=p_location AND can_export)),
  'opportunities',opps,'workflows',workflows,'records',records,'stages',COALESCE((SELECT data->'stages'
  FROM crm_suite_records WHERE location_id=p_location AND kind='stage' AND external_key='main'),
  '["New inquiry","In follow-up","Evaluation booked","Evaluated","Decision pending","Enrolled","Lost"]'),
  'reports',CASE WHEN corp THEN '[]'::jsonb ELSE crm_suite_reports(p_location,p_filter) END,
  'timezone',l.timezone,'generated_at',now());
END; $$;


ALTER FUNCTION "public"."crm_suite_snapshot"("p_location" "uuid", "p_filter" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."crm_suite_validate"("p_steps" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'pg_temp'
    AS $_$
DECLARE s jsonb; target text;
BEGIN
 IF jsonb_typeof(p_steps)<>'array' OR jsonb_array_length(p_steps) NOT BETWEEN 1 AND 40 THEN
  RAISE EXCEPTION 'A workflow requires 1–40 steps'; END IF;
 IF (SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(p_steps) x)<>jsonb_array_length(p_steps) THEN
  RAISE EXCEPTION 'Every step requires a unique identifier'; END IF;
 FOR s IN SELECT * FROM jsonb_array_elements(p_steps) LOOP
  IF COALESCE(s->>'id','')!~'^[a-zA-Z0-9_-]{1,60}$' OR COALESCE(s->>'type','') NOT IN
   ('wait','branch','reply_or_timeout','task','tag','draft','sms','exit') THEN RAISE EXCEPTION 'Unsupported step or channel'; END IF;
  IF s->>'type' IN ('wait','reply_or_timeout') AND COALESCE((s->>'minutes')::int,0) NOT BETWEEN 1 AND 43200 THEN RAISE EXCEPTION 'Wait must be 1–43200 minutes'; END IF;
  IF s->>'type' IN ('task','draft','sms') AND (COALESCE(length(trim(s->>'text')),0) NOT BETWEEN 1 AND 1600 OR s->>'text'~'\{\{|\[[^]]*\]') THEN RAISE EXCEPTION 'Resolved, nonblank step wording required'; END IF;
  IF s->>'type'='branch' AND (COALESCE(s->>'field','') NOT IN ('stage','consent','verified','hold') OR
   NOT (s ? 'yes' AND s ? 'no' AND s ? 'unknown')) THEN RAISE EXCEPTION 'Branch requires field, yes, no and unknown paths'; END IF;
   IF s->>'type'='reply_or_timeout' AND NOT(s?'yes' AND s?'no') THEN RAISE EXCEPTION 'Reply-or-timeout requires reply and timeout targets'; END IF;
   FOR target IN SELECT value FROM jsonb_each_text(s) WHERE key IN ('yes','no','unknown','next') LOOP
   IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_steps) x WHERE x->>'id'=target) THEN RAISE EXCEPTION 'Branch target not found'; END IF;
  END LOOP;
 END LOOP;
END; $_$;


ALTER FUNCTION "public"."crm_suite_validate"("p_steps" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."custom_access_token_hook"("event" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user_id   uuid;
  v_claims    jsonb;
  v_is_sa     boolean;
  v_tenant_id uuid;
  v_family_id uuid;
  v_app_role  text;
  v_slug      text;
BEGIN
  v_user_id := (event->>'user_id')::uuid;
  v_claims  := COALESCE(event->'claims', '{}'::jsonb);

  -- ── 0. Super admin ──────────────────────────────────────────────────────
  SELECT EXISTS(
    SELECT 1 FROM public.super_admins WHERE user_id = v_user_id
  ) INTO v_is_sa;

  IF v_is_sa THEN
    -- Also inject tenant_id if the super_admin has a tenant_slug in metadata.
    SELECT raw_user_meta_data->>'tenant_slug'
      INTO v_slug
      FROM auth.users
     WHERE id = v_user_id;

    IF v_slug IS NOT NULL THEN
      SELECT id INTO v_tenant_id
        FROM public.tenants
       WHERE slug = v_slug;
    END IF;

    IF v_tenant_id IS NOT NULL THEN
      v_claims := v_claims || jsonb_build_object(
        'app_role',  'super_admin',
        'tenant_id', v_tenant_id
      );
    ELSE
      v_claims := v_claims || jsonb_build_object('app_role', 'super_admin');
    END IF;

    RETURN jsonb_set(event, '{claims}', v_claims);
  END IF;

  -- ── 1. Parent / family ──────────────────────────────────────────────────
  SELECT tenant_id, id, role
    INTO v_tenant_id, v_family_id, v_app_role
    FROM public.families
   WHERE parent_user_id = v_user_id;

  IF v_tenant_id IS NOT NULL THEN
    v_claims := v_claims
      || jsonb_build_object(
           'tenant_id', v_tenant_id,
           'family_id', v_family_id,
           'app_role',  v_app_role
         );

  ELSE
    -- ── 2. Coach ────────────────────────────────────────────────────────
    SELECT tenant_id INTO v_tenant_id
      FROM public.coaches
     WHERE user_id = v_user_id AND is_active = true;

    IF v_tenant_id IS NOT NULL THEN
      v_claims := v_claims
        || jsonb_build_object(
             'tenant_id', v_tenant_id,
             'app_role',  'coach'
           );

    ELSE
      -- ── 3. Owner / admin ──────────────────────────────────────────────
      SELECT
        raw_user_meta_data->>'app_role',
        raw_user_meta_data->>'tenant_slug'
      INTO v_app_role, v_slug
      FROM auth.users
      WHERE id = v_user_id
        AND raw_user_meta_data->>'app_role' IN ('owner', 'admin');

      IF v_slug IS NOT NULL THEN
        SELECT id INTO v_tenant_id
          FROM public.tenants
         WHERE slug = v_slug;

        IF v_tenant_id IS NOT NULL THEN
          v_claims := v_claims
            || jsonb_build_object(
                 'tenant_id', v_tenant_id,
                 'app_role',  v_app_role
               );
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN jsonb_set(event, '{claims}', v_claims);
END;
$$;


ALTER FUNCTION "public"."custom_access_token_hook"("event" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."deduct_session_credit"("p_booking_id" "uuid") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_role              text;
  v_kid_id            uuid;
  v_tenant_id         uuid;
  v_membership_id     uuid;
  v_remaining         integer;
  v_new_remaining     integer;
  v_spw               integer;
  v_weekly_used       integer;
  v_period_start      date;
  v_new_weekly_used   integer;
BEGIN
  v_role := auth.jwt() ->> 'app_role';

  SELECT kid_id, tenant_id
  INTO   v_kid_id, v_tenant_id
  FROM   public.bookings
  WHERE  id = p_booking_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking_not_found' USING ERRCODE = 'P0001';
  END IF;

  IF v_role <> 'super_admin'
     AND (auth.jwt() ->> 'tenant_id')::uuid IS DISTINCT FROM v_tenant_id
  THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
  END IF;

  IF v_role = 'parent' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM   public.kids k
      JOIN   public.families f ON f.id = k.family_id
      WHERE  k.id             = v_kid_id
        AND  f.parent_user_id = auth.uid()
        AND  f.tenant_id      = v_tenant_id
    ) THEN
      RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- ── OTC path ─────────────────────────────────────────────────────────────
  SELECT id, sessions_remaining
  INTO   v_membership_id, v_remaining
  FROM   public.memberships
  WHERE  kid_id    = v_kid_id
    AND  tenant_id = v_tenant_id
    AND  plan_type = 'otc'
    AND  status    = 'active'
    AND  sessions_remaining IS NOT NULL
  ORDER BY started_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    IF v_remaining <= 0 THEN
      RAISE EXCEPTION 'no_session_credits' USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.memberships
    SET    sessions_remaining = sessions_remaining - 1,
           updated_at         = now()
    WHERE  id = v_membership_id
    RETURNING sessions_remaining INTO v_new_remaining;
    RETURN v_new_remaining;
  END IF;

  -- ── EFT path ─────────────────────────────────────────────────────────────
  SELECT id, sessions_per_week, weekly_sessions_used, weekly_period_start
  INTO   v_membership_id, v_spw, v_weekly_used, v_period_start
  FROM   public.memberships
  WHERE  kid_id            = v_kid_id
    AND  tenant_id         = v_tenant_id
    AND  plan_type         = 'eft'
    AND  status            = 'active'
    AND  sessions_per_week IS NOT NULL
  ORDER BY started_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    -- Reset period if stale
    IF v_period_start IS NULL
       OR v_period_start < date_trunc('week', current_date)::date
    THEN
      v_weekly_used  := 0;
      v_period_start := date_trunc('week', current_date)::date;
    END IF;

    IF v_weekly_used >= v_spw THEN
      RAISE EXCEPTION 'no_session_credits' USING ERRCODE = 'P0001';
    END IF;

    v_new_weekly_used := v_weekly_used + 1;

    UPDATE public.memberships
    SET    weekly_sessions_used  = v_new_weekly_used,
           weekly_period_start   = v_period_start,
           updated_at            = now()
    WHERE  id = v_membership_id;

    RETURN GREATEST(0, v_spw - v_new_weekly_used);
  END IF;

  -- EFT unlimited or untracked OTC
  RETURN -1;
END;
$$;


ALTER FUNCTION "public"."deduct_session_credit"("p_booking_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."deduct_session_credits"("p_kid_id" "uuid", "p_n" integer) RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_role              text;
  v_tenant_id         uuid;
  v_membership_id     uuid;
  v_remaining         integer;
  v_new_remaining     integer;
  v_spw               integer;
  v_weekly_used       integer;
  v_period_start      date;
  v_new_weekly_used   integer;
BEGIN
  IF p_n < 1 THEN
    RAISE EXCEPTION 'invalid_n' USING ERRCODE = 'P0001';
  END IF;

  v_role := auth.jwt() ->> 'app_role';

  SELECT f.tenant_id
  INTO   v_tenant_id
  FROM   public.kids k
  JOIN   public.families f ON f.id = k.family_id
  WHERE  k.id = p_kid_id
  LIMIT  1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'kid_not_found' USING ERRCODE = 'P0001';
  END IF;

  IF v_role <> 'super_admin'
     AND (auth.jwt() ->> 'tenant_id')::uuid IS DISTINCT FROM v_tenant_id
  THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
  END IF;

  IF v_role = 'parent' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM   public.kids k
      JOIN   public.families f ON f.id = k.family_id
      WHERE  k.id            = p_kid_id
        AND  f.parent_user_id = auth.uid()
        AND  f.tenant_id      = v_tenant_id
    ) THEN
      RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- ── OTC path ─────────────────────────────────────────────────────────────
  SELECT id, sessions_remaining
  INTO   v_membership_id, v_remaining
  FROM   public.memberships
  WHERE  kid_id    = p_kid_id
    AND  tenant_id = v_tenant_id
    AND  plan_type = 'otc'
    AND  status    = 'active'
    AND  sessions_remaining IS NOT NULL
  ORDER BY started_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    IF v_remaining < p_n THEN
      RAISE EXCEPTION 'no_session_credits' USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.memberships
    SET    sessions_remaining = sessions_remaining - p_n,
           updated_at         = now()
    WHERE  id = v_membership_id
    RETURNING sessions_remaining INTO v_new_remaining;
    RETURN v_new_remaining;
  END IF;

  -- ── EFT path ─────────────────────────────────────────────────────────────
  SELECT id, sessions_per_week, weekly_sessions_used, weekly_period_start
  INTO   v_membership_id, v_spw, v_weekly_used, v_period_start
  FROM   public.memberships
  WHERE  kid_id            = p_kid_id
    AND  tenant_id         = v_tenant_id
    AND  plan_type         = 'eft'
    AND  status            = 'active'
    AND  sessions_per_week IS NOT NULL
  ORDER BY started_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    IF v_period_start IS NULL
       OR v_period_start < date_trunc('week', current_date)::date
    THEN
      v_weekly_used  := 0;
      v_period_start := date_trunc('week', current_date)::date;
    END IF;

    IF v_weekly_used + p_n > v_spw THEN
      RAISE EXCEPTION 'no_session_credits' USING ERRCODE = 'P0001';
    END IF;

    v_new_weekly_used := v_weekly_used + p_n;

    UPDATE public.memberships
    SET    weekly_sessions_used  = v_new_weekly_used,
           weekly_period_start   = v_period_start,
           updated_at            = now()
    WHERE  id = v_membership_id;

    RETURN GREATEST(0, v_spw - v_new_weekly_used);
  END IF;

  RETURN -1;
END;
$$;


ALTER FUNCTION "public"."deduct_session_credits"("p_kid_id" "uuid", "p_n" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."detect_swing_pr"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_award constant int := 15;
  v_metric text;
  v_value  numeric;
  v_existing_value numeric;
  v_any_pr boolean := false;
  v_new_balance int;
  -- Iterate over the metrics we recognise as PR-eligible. launch_angle is
  -- intentionally excluded — "highest launch angle" isn't a meaningful PR.
  v_metrics text[] := ARRAY['exit_velocity_mph', 'distance_ft', 'pitch_speed_mph'];
BEGIN
  FOREACH v_metric IN ARRAY v_metrics LOOP
    v_value := CASE v_metric
      WHEN 'exit_velocity_mph' THEN NEW.exit_velocity_mph
      WHEN 'distance_ft'       THEN NEW.distance_ft::numeric
      WHEN 'pitch_speed_mph'   THEN NEW.pitch_speed_mph
    END;

    IF v_value IS NULL THEN CONTINUE; END IF;

    SELECT value INTO v_existing_value
      FROM public.personal_bests
     WHERE kid_id = NEW.kid_id AND metric = v_metric
     FOR UPDATE;

    IF NOT FOUND THEN
      -- First time we've seen this metric for this kid — it IS a PR by definition.
      INSERT INTO public.personal_bests (tenant_id, kid_id, metric, value, swing_id, achieved_at)
      VALUES (NEW.tenant_id, NEW.kid_id, v_metric, v_value, NEW.id, NEW.occurred_at);
      v_any_pr := true;
    ELSIF v_value > v_existing_value THEN
      UPDATE public.personal_bests
         SET value = v_value,
             swing_id = NEW.id,
             achieved_at = NEW.occurred_at
       WHERE kid_id = NEW.kid_id AND metric = v_metric;
      v_any_pr := true;
    END IF;
  END LOOP;

  IF v_any_pr THEN
    -- Mark the swing for the UI badge.
    UPDATE public.swings SET is_personal_best = true WHERE id = NEW.id;

    -- Award points + write ledger row. Guard with the partial unique index;
    -- a duplicate insert (e.g. trigger re-firing) becomes a graceful no-op.
    BEGIN
      UPDATE public.kids
         SET points_balance = points_balance + v_award
       WHERE id = NEW.kid_id
       RETURNING points_balance INTO v_new_balance;

      INSERT INTO public.points_ledger (
        tenant_id, kid_id, delta, reason, reference_type, reference_id, balance_after, note
      ) VALUES (
        NEW.tenant_id, NEW.kid_id, v_award, 'pr_hit', 'swing', NEW.id, v_new_balance,
        'New personal best'
      );
    EXCEPTION WHEN unique_violation THEN
      -- Already credited for this swing — undo the kids.points_balance bump
      -- so the ledger and the balance stay consistent.
      UPDATE public.kids
         SET points_balance = points_balance - v_award
       WHERE id = NEW.kid_id;
    END;
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."detect_swing_pr"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."enforce_booking_reservation"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_type public.session_types%ROWTYPE;
  v_rules public.scheduling_location_rules%ROWTYPE;
  v_capacity integer;
BEGIN
  IF TG_OP='UPDATE' AND
    ROW(NEW.tenant_id,NEW.location_id,NEW.kid_id,NEW.coach_id,NEW.session_type_id,NEW.scheduled_start,NEW.scheduled_end,NEW.cage_number)
    IS NOT DISTINCT FROM
    ROW(OLD.tenant_id,OLD.location_id,OLD.kid_id,OLD.coach_id,OLD.session_type_id,OLD.scheduled_start,OLD.scheduled_end,OLD.cage_number)
    AND NOT (OLD.status IN ('cancelled','no_show') AND NEW.status NOT IN ('cancelled','no_show')) THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN RAISE EXCEPTION 'tenant_change_forbidden'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||NEW.tenant_id::text,0));
  SELECT * INTO v_type FROM public.session_types WHERE id=NEW.session_type_id AND tenant_id=NEW.tenant_id AND is_active;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.locations WHERE id=NEW.location_id AND tenant_id=NEW.tenant_id)
    OR (NEW.kid_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.kids k JOIN public.families f ON f.id=k.family_id WHERE k.id=NEW.kid_id AND f.tenant_id=NEW.tenant_id)) THEN
    RAISE EXCEPTION 'invalid_booking_references';
  END IF;
  IF NEW.coach_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.coaches c JOIN public.coach_locations cl ON cl.coach_id=c.id
    WHERE c.id=NEW.coach_id AND c.tenant_id=NEW.tenant_id AND c.is_active AND cl.location_id=NEW.location_id
  ) THEN RAISE EXCEPTION 'coach_not_eligible_at_location'; END IF;
  IF NEW.scheduled_start IS NULL OR NEW.scheduled_end IS NULL OR NOT isfinite(NEW.scheduled_start)
    OR NOT isfinite(NEW.scheduled_end) OR NEW.scheduled_end<=NEW.scheduled_start THEN RAISE EXCEPTION 'invalid_booking_dates'; END IF;
  IF NEW.status IN ('cancelled','no_show') THEN RETURN NEW; END IF;
  IF NEW.cage_number IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.scheduling_resources r WHERE r.tenant_id=NEW.tenant_id
      AND r.location_id=NEW.location_id AND r.cage_number=NEW.cage_number AND r.is_active
      AND (r.purpose='both' OR r.purpose=CASE WHEN v_type.type_category='cage' THEN 'rental' ELSE 'instruction' END))
      THEN RAISE EXCEPTION 'resource_policy_required'; END IF;
    IF EXISTS (SELECT 1 FROM public.bookings b WHERE b.id<>NEW.id AND b.tenant_id=NEW.tenant_id
      AND b.location_id=NEW.location_id AND b.cage_number=NEW.cage_number
      AND b.status NOT IN ('cancelled','no_show')
      AND b.scheduled_start<NEW.scheduled_end AND b.scheduled_end>NEW.scheduled_start)
      THEN RAISE EXCEPTION 'resource_not_available'; END IF;
  END IF;
  SELECT * INTO v_rules FROM public.scheduling_location_rules WHERE location_id=NEW.location_id
    AND tenant_id=NEW.tenant_id AND approved_at IS NOT NULL AND capacity_source='manual';
  v_capacity := CASE WHEN v_type.type_category='cage' THEN v_rules.rental_capacity ELSE v_rules.lesson_capacity END;
  IF NEW.coach_id IS NULL AND v_capacity IS NULL THEN RAISE EXCEPTION 'capacity_policy_required'; END IF;
  IF v_capacity IS NOT NULL AND NOT public.booking_capacity_has_room(NEW.tenant_id,NEW.location_id,
    v_type.type_category='cage',NEW.scheduled_start,NEW.scheduled_end,NEW.id,1)
    THEN RAISE EXCEPTION 'slot_not_available'; END IF;
  -- Preserve the legacy internal coach-slot contract as an additional guard.
  IF NEW.coach_id IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.bookings b WHERE b.id<>NEW.id AND b.tenant_id=NEW.tenant_id AND b.coach_id=NEW.coach_id
      AND b.status NOT IN ('cancelled','no_show') AND b.scheduled_start<NEW.scheduled_end AND b.scheduled_end>NEW.scheduled_start
      AND ROW(b.session_type_id,b.scheduled_start,b.scheduled_end) IS DISTINCT FROM ROW(NEW.session_type_id,NEW.scheduled_start,NEW.scheduled_end))
    OR (SELECT count(*) FROM public.bookings b WHERE b.id<>NEW.id AND b.tenant_id=NEW.tenant_id AND b.coach_id=NEW.coach_id
      AND b.session_type_id=NEW.session_type_id AND b.status NOT IN ('cancelled','no_show')
      AND b.scheduled_start<NEW.scheduled_end AND b.scheduled_end>NEW.scheduled_start)>=v_type.capacity
  ) THEN RAISE EXCEPTION 'slot_not_available'; END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."enforce_booking_reservation"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."expire_stale_waitlist_entries"() RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_supabase_url     text;
  v_service_role_key text;
  r                  record;
BEGIN
  v_supabase_url     := current_setting('app.settings.supabase_url', true);
  v_service_role_key := current_setting('app.settings.service_role_key', true);

  -- Expire entries past their claim_deadline
  FOR r IN
    UPDATE public.booking_waitlist
    SET status = 'expired', updated_at = now()
    WHERE status = 'notified'
      AND claim_deadline < now()
    RETURNING session_slot_key, tenant_id
  LOOP
    IF v_supabase_url IS NOT NULL AND v_supabase_url <> '' THEN
      PERFORM net.http_post(
        url     := v_supabase_url || '/functions/v1/promote-waitlist',
        headers := jsonb_build_object(
          'Content-Type',  'application/json',
          'Authorization', 'Bearer ' || v_service_role_key
        ),
        body    := jsonb_build_object(
          'session_slot_key', r.session_slot_key,
          'tenant_id',        r.tenant_id::text
        )
      );
    END IF;
  END LOOP;
END;
$$;


ALTER FUNCTION "public"."expire_stale_waitlist_entries"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."finish_marketing_report"("p_key" "text", "p_lease" "uuid", "p_payload" "jsonb", "p_error" "text" DEFAULT NULL::"text") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  if p_error is null then
    update marketing_report_snapshots set payload=p_payload,last_success_at=now(),
      state='idle',attempts=0,last_error=null,lease_token=null,lease_until=null,next_attempt_at=now()
      where cache_key=p_key and lease_token=p_lease and state='running';
  else
    -- Failed imports never replace the last successful payload or timestamp.
    update marketing_report_snapshots set state='error',attempts=attempts+1,
      last_error=left(p_error,240),
      next_attempt_at=now()+make_interval(secs=>least(86400,900*power(2,least(attempts,7)))::integer),
      lease_token=null,lease_until=null
      where cache_key=p_key and lease_token=p_lease and state='running';
  end if;
  return found;
end $$;


ALTER FUNCTION "public"."finish_marketing_report"("p_key" "text", "p_lease" "uuid", "p_payload" "jsonb", "p_error" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."fulfill_confirmed_camp_purchase"("p_confirmation_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_purchase public.camp_purchase_confirmations%ROWTYPE;
  v_event public.camp_events%ROWTYPE;
  v_enrollment public.camp_enrollments%ROWTYPE;
  v_day public.camp_event_days%ROWTYPE;
  v_booking uuid;
  v_ids jsonb;
BEGIN
  IF auth.jwt()->>'role' IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  SELECT * INTO v_purchase FROM public.camp_purchase_confirmations WHERE id=p_confirmation_id;
  IF NOT FOUND OR v_purchase.status<>'confirmed' THEN RAISE EXCEPTION 'confirmed_camp_purchase_required'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||v_purchase.tenant_id::text,0));
  SELECT * INTO v_purchase FROM public.camp_purchase_confirmations WHERE id=p_confirmation_id FOR UPDATE;
  IF v_purchase.status<>'confirmed' THEN RAISE EXCEPTION 'confirmed_camp_purchase_required'; END IF;
  SELECT * INTO v_event FROM public.camp_events WHERE id=v_purchase.event_id AND tenant_id=v_purchase.tenant_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid_camp_purchase_references'; END IF;
  SELECT * INTO v_enrollment FROM public.camp_enrollments WHERE confirmation_id=v_purchase.id;
  IF NOT FOUND THEN
    IF v_event.status<>'ready' OR NOT v_event.sales_enabled OR v_event.financial_policy_approved_at IS NULL
      OR v_event.financial_policy_approved_by IS NULL OR NULLIF(trim(v_event.financial_policy_reference),'') IS NULL
      THEN RAISE EXCEPTION 'camp_sales_disabled'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.kids k JOIN public.families f ON f.id=k.family_id
      WHERE k.id=v_purchase.kid_id AND f.tenant_id=v_event.tenant_id
        AND f.primary_location_id=v_event.location_id) THEN RAISE EXCEPTION 'invalid_camp_purchase_references'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.camp_event_days WHERE event_id=v_event.id)
      OR EXISTS (SELECT 1 FROM public.camp_event_days WHERE event_id=v_event.id AND starts_at<=now())
      THEN RAISE EXCEPTION 'full_future_camp_schedule_required'; END IF;
    IF EXISTS (SELECT 1 FROM public.camp_enrollments WHERE event_id=v_event.id AND kid_id=v_purchase.kid_id)
      THEN RAISE EXCEPTION 'athlete_already_enrolled_requires_payment_review'; END IF;
    IF (SELECT count(*) FROM public.camp_enrollments WHERE event_id=v_event.id)>=v_event.capacity THEN RAISE EXCEPTION 'camp_capacity_reached'; END IF;
    INSERT INTO public.camp_enrollments(tenant_id,location_id,event_id,confirmation_id,kid_id)
      VALUES(v_event.tenant_id,v_event.location_id,v_event.id,v_purchase.id,v_purchase.kid_id) RETURNING * INTO v_enrollment;
    PERFORM set_config('app.camp_fulfillment','on',true);
    FOR v_day IN SELECT * FROM public.camp_event_days WHERE event_id=v_event.id ORDER BY day_number LOOP
      IF v_day.tenant_id<>v_event.tenant_id OR v_day.location_id<>v_event.location_id THEN RAISE EXCEPTION 'invalid_camp_day_references'; END IF;
      IF v_day.cage_number IS NOT NULL AND (
        NOT EXISTS (SELECT 1 FROM public.scheduling_resources WHERE tenant_id=v_event.tenant_id
          AND location_id=v_event.location_id AND cage_number=v_day.cage_number AND is_active AND purpose IN ('instruction','both'))
        OR NOT public.is_scheduling_resource_free(v_event.tenant_id,v_event.location_id,v_day.cage_number,v_day.starts_at,v_day.ends_at,NULL,v_day.id)
      ) THEN RAISE EXCEPTION 'camp_resource_not_available'; END IF;
      -- A confirmed camp purchase is the event entitlement. Membership lesson
      -- credits are neither charged nor fabricated; facility guards still run.
      INSERT INTO public.bookings(tenant_id,location_id,kid_id,coach_id,session_type_id,scheduled_start,scheduled_end,status)
        VALUES(v_event.tenant_id,v_event.location_id,v_purchase.kid_id,NULL,v_event.session_type_id,v_day.starts_at,v_day.ends_at,'confirmed')
        RETURNING id INTO v_booking;
      INSERT INTO public.camp_roster_entries(booking_id,tenant_id,location_id,enrollment_id,day_id)
        VALUES(v_booking,v_event.tenant_id,v_event.location_id,v_enrollment.id,v_day.id);
    END LOOP;
    PERFORM set_config('app.camp_fulfillment','off',true);
  END IF;
  SELECT jsonb_agg(r.booking_id ORDER BY d.day_number) INTO v_ids FROM public.camp_roster_entries r
    JOIN public.camp_event_days d ON d.id=r.day_id WHERE r.enrollment_id=v_enrollment.id;
  RETURN jsonb_build_object('enrollment_id',v_enrollment.id,'booking_ids',v_ids);
END;
$$;


ALTER FUNCTION "public"."fulfill_confirmed_camp_purchase"("p_confirmation_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."gen_redemption_code"() RETURNS "text"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code     text := '';
  i          int;
BEGIN
  FOR i IN 1..8 LOOP
    v_code := v_code || substr(
      v_alphabet,
      1 + floor(random() * length(v_alphabet))::int,
      1
    );
  END LOOP;
  RETURN v_code;
END;
$$;


ALTER FUNCTION "public"."gen_redemption_code"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_bookings_staff_checkin_roster"("p_start" timestamp with time zone, "p_end" timestamp with time zone) RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT COALESCE(jsonb_agg(entry || jsonb_build_object('can_correct_instructor',
    public.can_correct_booking_instructor((auth.jwt()->>'tenant_id')::uuid,(entry->>'location_id')::uuid))
    ORDER BY entry->>'scheduled_start',entry->>'id'),'[]'::jsonb)
  FROM jsonb_array_elements(public.get_scoped_staff_checkin_roster(p_start,p_end)) entry;
$$;


ALTER FUNCTION "public"."get_bookings_staff_checkin_roster"("p_start" timestamp with time zone, "p_end" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_checkin_instructors"("p_location_id" "uuid") RETURNS TABLE("id" "uuid", "first_name" "text", "last_name" "text")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT c.id,c.first_name,c.last_name FROM public.coaches c
    JOIN public.coach_locations cl ON cl.coach_id=c.id
    WHERE cl.location_id=p_location_id AND c.is_active
      AND public.can_manage_booking_location(c.tenant_id,p_location_id)
    ORDER BY c.first_name,c.last_name;
$$;


ALTER FUNCTION "public"."get_checkin_instructors"("p_location_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_coach_hours"("p_tenant_id" "uuid", "p_start_date" "date", "p_end_date" "date") RETURNS TABLE("coach_id" "uuid", "coach_name" "text", "confirmed_count" bigint, "completed_count" bigint, "no_show_count" bigint, "cancelled_count" bigint, "total_hours" numeric)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT
    c.id                                                     AS coach_id,
    (c.first_name || ' ' || c.last_name)                    AS coach_name,
    COUNT(*) FILTER (WHERE b.status = 'confirmed')           AS confirmed_count,
    COUNT(*) FILTER (WHERE b.status = 'completed')           AS completed_count,
    COUNT(*) FILTER (WHERE b.status = 'no_show')             AS no_show_count,
    COUNT(*) FILTER (WHERE b.status = 'cancelled')           AS cancelled_count,
    COALESCE(
      ROUND(
        SUM(
          EXTRACT(EPOCH FROM (b.scheduled_end - b.scheduled_start)) / 3600.0
        ) FILTER (WHERE b.status = 'completed')
      , 2),
      0
    )                                                        AS total_hours
  FROM public.coaches c
  LEFT JOIN public.bookings b
    ON  b.coach_id  = c.id
    AND b.tenant_id = p_tenant_id
    AND b.scheduled_start >= p_start_date::timestamptz
    AND b.scheduled_start <  (p_end_date + 1)::timestamptz
  WHERE c.tenant_id  = p_tenant_id
    AND c.is_active  = true
  GROUP BY c.id, c.first_name, c.last_name
  ORDER BY coach_name;
$$;


ALTER FUNCTION "public"."get_coach_hours"("p_tenant_id" "uuid", "p_start_date" "date", "p_end_date" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_coaching_report"("p_start" "date", "p_end" "date") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF auth.uid() IS NULL OR COALESCE(auth.jwt()->>'app_role','') NOT IN ('owner','admin') THEN
    RAISE EXCEPTION 'PERMISSION_DENIED';
  END IF;
  IF p_start IS NULL OR p_end IS NULL OR p_end<p_start OR p_end-p_start>3660 THEN RAISE EXCEPTION 'invalid_report_range'; END IF;
  RETURN COALESCE((WITH lesson AS (
    SELECT b.id,b.actual_coach_id,b.scheduled_start,b.scheduled_end,b.status,
      concat_ws(' ',k.first_name,k.last_name) AS kid_name,
      CASE WHEN c.id IS NULL THEN NULL ELSE concat_ws(' ',c.first_name,c.last_name) END AS actual_coach_name,
      st.name AS type_name,r.score AS rating,
      b.status='completed' AND b.scheduled_end<=now() AND b.actual_coach_id IS NOT NULL
        AND lower(trim(st.name))='hitting lesson' AS eligible
    FROM public.bookings b JOIN public.session_types st ON st.id=b.session_type_id
    LEFT JOIN public.kids k ON k.id=b.kid_id LEFT JOIN public.coaches c ON c.id=b.actual_coach_id
    LEFT JOIN public.lesson_ratings r ON r.booking_id=b.id
    WHERE b.status IN ('completed','no_show','cancelled') AND st.type_category<>'cage'
      AND b.kid_id IS NOT NULL AND public.can_manage_booking_location(b.tenant_id,b.location_id)
      AND (b.scheduled_start AT TIME ZONE COALESCE((SELECT timezone FROM public.locations WHERE id=b.location_id),'UTC'))::date BETWEEN p_start AND p_end
  ), groups AS (
    SELECT actual_coach_id,
      count(*) FILTER (WHERE status='completed') AS completed_count,
      count(*) FILTER (WHERE status='no_show') AS no_show_count,
      count(*) FILTER (WHERE status='cancelled') AS cancelled_count,
      COALESCE(sum(EXTRACT(EPOCH FROM scheduled_end-scheduled_start)/3600) FILTER (WHERE status='completed'),0) AS total_hours,
      avg(rating) FILTER (WHERE eligible) AS avg_rating,
      count(rating) FILTER (WHERE eligible) AS rated_count,
      count(*) FILTER (WHERE eligible) AS eligible_count,
      jsonb_agg(jsonb_build_object('id',id,'kid_name',kid_name,'scheduled_start',scheduled_start,
        'scheduled_end',scheduled_end,'actual_coach_name',actual_coach_name,'type_name',type_name,'status',status,'rating',rating)
        ORDER BY scheduled_start DESC,id) AS lessons
    FROM lesson GROUP BY actual_coach_id
  )
  SELECT jsonb_agg(to_jsonb(report) ORDER BY coach_name) FROM (
    SELECT COALESCE(g.actual_coach_id::text,'unattributed') AS coach_id,
      CASE WHEN c.id IS NULL THEN 'Actual instructor not recorded' ELSE concat_ws(' ',c.first_name,c.last_name) END AS coach_name,
      g.completed_count,g.no_show_count,g.cancelled_count,g.total_hours,g.avg_rating,g.rated_count,g.eligible_count,
      c.original_hire_date,(c.original_hire_date+interval '1 year')::date AS first_anniversary,g.lessons
    FROM groups g LEFT JOIN public.coaches c ON c.id=g.actual_coach_id
  ) report),'[]'::jsonb);
END;
$$;


ALTER FUNCTION "public"."get_coaching_report"("p_start" "date", "p_end" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_day_slot_availability"("p_tenant_id" "uuid", "p_session_type_id" "uuid", "p_start" timestamp with time zone, "p_end" timestamp with time zone) RETURNS TABLE("session_slot_key" "text", "confirmed_count" bigint, "waitlist_count" bigint, "capacity" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_capacity int;
BEGIN
  SELECT st.capacity INTO v_capacity
  FROM public.session_types st
  WHERE st.id = p_session_type_id AND st.tenant_id = p_tenant_id;

  IF v_capacity IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH confirmed AS (
    SELECT
      b.coach_id::text || '_' || to_char(b.scheduled_start AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS slot_key,
      COUNT(*) AS cnt
    FROM public.bookings b
    WHERE
      b.tenant_id = p_tenant_id
      AND b.session_type_id = p_session_type_id
      AND b.scheduled_start >= p_start
      AND b.scheduled_start < p_end
      AND b.status NOT IN ('cancelled', 'no_show')
    GROUP BY b.coach_id, b.scheduled_start
  ),
  waitlisted AS (
    SELECT
      w.session_slot_key AS slot_key,
      COUNT(*) AS cnt
    FROM public.booking_waitlist w
    WHERE
      w.tenant_id = p_tenant_id
      AND w.session_type_id = p_session_type_id
      AND w.scheduled_start >= p_start
      AND w.scheduled_start < p_end
      AND w.status IN ('waiting', 'notified')
    GROUP BY w.session_slot_key
  )
  SELECT
    COALESCE(c.slot_key, wl.slot_key) AS session_slot_key,
    COALESCE(c.cnt, 0)                AS confirmed_count,
    COALESCE(wl.cnt, 0)               AS waitlist_count,
    v_capacity                         AS capacity
  FROM confirmed c
  FULL OUTER JOIN waitlisted wl ON wl.slot_key = c.slot_key;
END;
$$;


ALTER FUNCTION "public"."get_day_slot_availability"("p_tenant_id" "uuid", "p_session_type_id" "uuid", "p_start" timestamp with time zone, "p_end" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_family_coaching_records"("p_kid" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF NOT COALESCE(public.owns_coaching_athlete(p_kid),false) THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  RETURN jsonb_build_object(
    'games',COALESCE((SELECT jsonb_agg(to_jsonb(g) ORDER BY game_date DESC,created_at DESC) FROM public.self_reported_games g WHERE kid_id=p_kid),'[]'::jsonb),
    'lessons',COALESCE((SELECT jsonb_agg(to_jsonb(l) ORDER BY scheduled_start DESC) FROM (
      SELECT b.id,b.scheduled_start,b.scheduled_end,b.actual_coach_id,
        concat_ws(' ',c.first_name,c.last_name) AS instructor,st.name AS type_name,
        (SELECT to_jsonb(r) FROM public.lesson_ratings r WHERE r.booking_id=b.id) AS rating
      FROM public.bookings b JOIN public.session_types st ON st.id=b.session_type_id
      JOIN public.coaches c ON c.id=b.actual_coach_id
      WHERE b.kid_id=p_kid AND b.status='completed' AND b.scheduled_end<=now()
        AND b.tenant_id=(auth.jwt()->>'tenant_id')::uuid AND lower(trim(st.name))='hitting lesson'
    ) l),'[]'::jsonb));
END;
$$;


ALTER FUNCTION "public"."get_family_coaching_records"("p_kid" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_hittrax_leaderboard"("p_metric" "text", "p_scope" "text" DEFAULT 'national'::"text", "p_location_id" "uuid" DEFAULT NULL::"uuid", "p_age_group" "text" DEFAULT NULL::"text") RETURNS TABLE("kid_id" "uuid", "first_name" "text", "last_name" "text", "age_group" "text", "value" numeric, "rank" bigint)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_tenant_id uuid;
BEGIN
  -- Tenant guard.
  v_tenant_id := NULLIF(auth.jwt() ->> 'tenant_id', '')::uuid;
  IF v_tenant_id IS NULL THEN
    RAISE EXCEPTION 'get_hittrax_leaderboard: missing tenant_id claim' USING ERRCODE = '28000';
  END IF;

  -- Validate metric.
  IF p_metric NOT IN ('exit_velocity_mph', 'distance_ft') THEN
    RAISE EXCEPTION 'get_hittrax_leaderboard: unsupported metric %', p_metric USING ERRCODE = '22023';
  END IF;

  -- Validate scope.
  IF p_scope NOT IN ('national', 'clubhouse') THEN
    RAISE EXCEPTION 'get_hittrax_leaderboard: unsupported scope %', p_scope USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH ranked AS (
    SELECT
      k.id                                                          AS kid_id,
      k.first_name,
      k.last_name,
      k.age_group,
      pb.value,
      RANK() OVER (ORDER BY pb.value DESC)                          AS rank
    FROM public.personal_bests pb
    JOIN public.kids k
      ON k.id = pb.kid_id
    -- Clubhouse scope: filter via families.primary_location_id (location lives
    -- on the family row, not the kid row).
    LEFT JOIN public.families f
      ON f.id = k.family_id
    WHERE pb.tenant_id  = v_tenant_id
      AND pb.metric     = p_metric
      -- Age-group filter:
      --   NULL          → all groups (ranked + unranked)
      --   'unranked'    → only kids with no age_group set
      --   anything else → exact match
      AND (
        p_age_group IS NULL
        OR (p_age_group = 'unranked' AND k.age_group IS NULL)
        OR (p_age_group <> 'unranked' AND k.age_group = p_age_group)
      )
      -- Scope filter: clubhouse uses families.primary_location_id.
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
   -- Clubhouse: top 10 athletes per location.
   -- National:  top 40 athletes across all locations.
   WHERE r.rank <= CASE WHEN p_scope = 'clubhouse' THEN 10 ELSE 40 END
   ORDER BY r.rank, r.first_name;
END;
$$;


ALTER FUNCTION "public"."get_hittrax_leaderboard"("p_metric" "text", "p_scope" "text", "p_location_id" "uuid", "p_age_group" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_hittrax_leaderboard"("p_metric" "text", "p_scope" "text" DEFAULT 'national'::"text", "p_location_id" "uuid" DEFAULT NULL::"uuid", "p_age_group" "text" DEFAULT NULL::"text", "p_sport_type" "text" DEFAULT NULL::"text") RETURNS TABLE("kid_id" "uuid", "first_name" "text", "last_name" "text", "age_group" "text", "value" numeric, "rank" bigint)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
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


ALTER FUNCTION "public"."get_hittrax_leaderboard"("p_metric" "text", "p_scope" "text", "p_location_id" "uuid", "p_age_group" "text", "p_sport_type" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_kid_weekly_rank_delta"("p_kid_id" "uuid") RETURNS integer
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_jwt_tenant_id uuid := NULLIF(auth.jwt() ->> 'tenant_id', '')::uuid;
  v_kid_tenant_id uuid;
  v_rank_now      int;
  v_rank_then     int;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'get_kid_weekly_rank_delta: not authenticated' USING ERRCODE = '28000';
  END IF;
  IF v_jwt_tenant_id IS NULL THEN
    RAISE EXCEPTION 'get_kid_weekly_rank_delta: missing tenant_id claim' USING ERRCODE = '28000';
  END IF;

  -- `kids` has no direct tenant_id column — tenant lives on families.
  SELECT f.tenant_id
    INTO v_kid_tenant_id
    FROM public.kids k
    JOIN public.families f ON f.id = k.family_id
   WHERE k.id = p_kid_id;
  IF v_kid_tenant_id IS NULL OR v_kid_tenant_id <> v_jwt_tenant_id THEN
    -- Refuse to leak across tenants. NULL signals "no rank data".
    RETURN NULL;
  END IF;

  WITH top50 AS (
    SELECT k.id, k.points_balance
      FROM public.kids k
      JOIN public.families f ON f.id = k.family_id
     WHERE f.tenant_id = v_jwt_tenant_id
     ORDER BY k.points_balance DESC
     LIMIT 50
  ),
  ranked_now AS (
    SELECT id, ROW_NUMBER() OVER (ORDER BY points_balance DESC, id) AS rnk FROM top50
  ),
  recent AS (
    SELECT pl.kid_id, COALESCE(SUM(pl.delta), 0)::int AS d
      FROM public.points_ledger pl
     WHERE pl.tenant_id = v_jwt_tenant_id
       AND pl.created_at >= now() - INTERVAL '7 days'
     GROUP BY pl.kid_id
  ),
  ranked_then AS (
    SELECT t.id,
           ROW_NUMBER() OVER (
             ORDER BY (t.points_balance - COALESCE(r.d, 0)) DESC, t.id
           ) AS rnk
      FROM top50 t
      LEFT JOIN recent r ON r.kid_id = t.id
  )
  SELECT (SELECT rnk FROM ranked_then WHERE id = p_kid_id),
         (SELECT rnk FROM ranked_now  WHERE id = p_kid_id)
    INTO v_rank_then, v_rank_now;

  IF v_rank_now IS NULL OR v_rank_then IS NULL THEN RETURN NULL; END IF;

  -- Positive = climbed (lower rank number is better).
  RETURN v_rank_then - v_rank_now;
END;
$$;


ALTER FUNCTION "public"."get_kid_weekly_rank_delta"("p_kid_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_lesson_count_leaderboard"("p_location_id" "uuid" DEFAULT NULL::"uuid") RETURNS TABLE("kid_id" "uuid", "first_name" "text", "last_name" "text", "lesson_count" bigint, "rank" bigint)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_tenant_id uuid;
BEGIN
  v_tenant_id := NULLIF(auth.jwt() ->> 'tenant_id', '')::uuid;
  IF v_tenant_id IS NULL THEN
    RAISE EXCEPTION 'get_lesson_count_leaderboard: missing tenant_id claim' USING ERRCODE = '28000';
  END IF;

  RETURN QUERY
  WITH lesson_counts AS (
    SELECT
      b.kid_id,
      COUNT(*)::bigint AS lesson_count
    FROM public.bookings b
    JOIN public.memberships m
      ON m.kid_id    = b.kid_id
     AND m.tenant_id = v_tenant_id
     AND m.status    = 'active'
    WHERE b.tenant_id  = v_tenant_id
      AND b.status     = 'completed'
      AND (p_location_id IS NULL OR b.location_id = p_location_id)
    GROUP BY b.kid_id
  ),
  ranked AS (
    SELECT
      lc.kid_id,
      k.first_name,
      k.last_name,
      lc.lesson_count,
      RANK() OVER (ORDER BY lc.lesson_count DESC) AS rank
    FROM lesson_counts lc
    JOIN public.kids k ON k.id = lc.kid_id
  )
  SELECT r.kid_id, r.first_name, r.last_name, r.lesson_count, r.rank
    FROM ranked r
   -- Location-scoped (clubhouse): top 10.
   -- All locations (national): top 40.
   WHERE r.rank <= CASE WHEN p_location_id IS NOT NULL THEN 10 ELSE 40 END
   ORDER BY r.rank, r.first_name;
END;
$$;


ALTER FUNCTION "public"."get_lesson_count_leaderboard"("p_location_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_my_coach_id"() RETURNS "uuid"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT id FROM public.coaches WHERE user_id = auth.uid() LIMIT 1;
$$;


ALTER FUNCTION "public"."get_my_coach_id"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_my_coach_preset"() RETURNS "text"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT capabilities->>'preset'
    FROM public.coaches
   WHERE user_id = auth.uid()
   LIMIT 1;
$$;


ALTER FUNCTION "public"."get_my_coach_preset"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_player_coaching_history"("p_kid" "uuid", "p_page" integer DEFAULT 1) RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE v_total bigint; v_rows jsonb;
BEGIN
  IF auth.uid() IS NULL OR COALESCE(auth.jwt()->>'app_role','') NOT IN ('owner','admin')
    OR NOT EXISTS (SELECT 1 FROM public.kids k JOIN public.families f ON f.id=k.family_id
      WHERE k.id=p_kid AND f.tenant_id=(auth.jwt()->>'tenant_id')::uuid)
    THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  IF p_page IS NULL OR p_page NOT BETWEEN 1 AND 100000 THEN RAISE EXCEPTION 'invalid_history_page'; END IF;
  SELECT count(*) INTO v_total FROM public.bookings b
    WHERE b.kid_id=p_kid AND b.status IN ('completed','no_show','cancelled')
      AND public.can_manage_booking_location(b.tenant_id,b.location_id);
  SELECT COALESCE(jsonb_agg(to_jsonb(l) ORDER BY scheduled_start DESC,id),'[]'::jsonb) INTO v_rows FROM (
    SELECT b.id,concat_ws(' ',k.first_name,k.last_name) AS kid_name,b.scheduled_start,b.scheduled_end,
      CASE WHEN c.id IS NULL THEN NULL ELSE concat_ws(' ',c.first_name,c.last_name) END AS actual_coach_name,
      st.name AS type_name,b.status,r.score AS rating
    FROM public.bookings b JOIN public.kids k ON k.id=b.kid_id
    JOIN public.session_types st ON st.id=b.session_type_id
    LEFT JOIN public.coaches c ON c.id=b.actual_coach_id LEFT JOIN public.lesson_ratings r ON r.booking_id=b.id
    WHERE b.kid_id=p_kid AND b.status IN ('completed','no_show','cancelled')
      AND public.can_manage_booking_location(b.tenant_id,b.location_id)
    ORDER BY b.scheduled_start DESC,b.id LIMIT 50 OFFSET (p_page-1)*50
  ) l;
  RETURN jsonb_build_object('rows',v_rows,'total',v_total);
END;
$$;


ALTER FUNCTION "public"."get_player_coaching_history"("p_kid" "uuid", "p_page" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_public_availability"("p_tenant_slug" "text", "p_date_range_start" "date", "p_date_range_end" "date", "p_duration_minutes" integer DEFAULT 60) RETURNS TABLE("coach_id" "uuid", "coach_first_name" "text", "coach_last_name" "text", "location_id" "uuid", "location_name" "text", "slot_date" "date", "start_time" time without time zone, "end_time" time without time zone, "is_available" boolean)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_tenant_id uuid;
  v_dur       interval;
BEGIN
  SELECT t.id INTO v_tenant_id FROM public.tenants t WHERE t.slug = p_tenant_slug;
  IF v_tenant_id IS NULL THEN RETURN; END IF;

  -- Safety: cap range to 30 days; cap duration to 8 hours
  IF p_date_range_end - p_date_range_start > 30 THEN
    p_date_range_end := p_date_range_start + 30;
  END IF;
  IF p_duration_minutes < 15  THEN p_duration_minutes := 15;  END IF;
  IF p_duration_minutes > 480 THEN p_duration_minutes := 480; END IF;

  v_dur := (p_duration_minutes::text || ' minutes')::interval;

  -- For every coach availability window on every date in range, generate
  -- discrete start times spaced v_dur apart.  Each slot is
  -- [slot_start, slot_start + v_dur] and must fit entirely within the window.
  RETURN QUERY
  WITH windows AS (
    SELECT
      c.id          AS coach_id,
      c.first_name  AS coach_first_name,
      c.last_name   AS coach_last_name,
      l.id          AS location_id,
      l.name        AS location_name,
      d.dt::date    AS slot_date,
      ca.start_time,
      ca.end_time
    FROM generate_series(
      p_date_range_start::timestamp,
      p_date_range_end::timestamp,
      '1 day'::interval
    ) AS d(dt)
    JOIN public.coach_availability ca
      ON  ca.tenant_id   = v_tenant_id
      AND ca.day_of_week = EXTRACT(DOW FROM d.dt)::int
      AND (ca.effective_from  IS NULL OR ca.effective_from  <= d.dt::date)
      AND (ca.effective_until IS NULL OR ca.effective_until >= d.dt::date)
    JOIN public.coaches c
      ON  c.id        = ca.coach_id
      AND c.tenant_id = v_tenant_id
      AND c.is_active = true
    JOIN public.locations l
      ON  l.id        = ca.location_id
      AND l.tenant_id = v_tenant_id
    WHERE d.dt::date >= CURRENT_DATE
  )
  SELECT
    w.coach_id,
    w.coach_first_name,
    w.coach_last_name,
    w.location_id,
    w.location_name,
    w.slot_date,
    gs.slot_start::time                  AS start_time,
    (gs.slot_start + v_dur)::time        AS end_time,
    NOT EXISTS (
      SELECT 1
      FROM public.bookings b
      WHERE b.tenant_id      = v_tenant_id
        AND b.coach_id       = w.coach_id
        AND b.status         NOT IN ('cancelled', 'no_show')
        AND b.scheduled_start < (gs.slot_start + v_dur)::timestamptz
        AND b.scheduled_end   >  gs.slot_start::timestamptz
    )                                    AS is_available
  FROM windows w
  CROSS JOIN LATERAL generate_series(
    (w.slot_date + w.start_time)::timestamp,
    (w.slot_date + w.end_time)::timestamp - v_dur,
    v_dur
  ) AS gs(slot_start)
  ORDER BY w.slot_date, gs.slot_start::time, w.coach_first_name;
END;
$$;


ALTER FUNCTION "public"."get_public_availability"("p_tenant_slug" "text", "p_date_range_start" "date", "p_date_range_end" "date", "p_duration_minutes" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_public_session_types"("p_tenant_slug" "text") RETURNS TABLE("id" "uuid", "name" "text", "type_category" "text", "duration_minutes" integer, "base_price_cents" integer, "description" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_tenant_id uuid;
BEGIN
  SELECT t.id INTO v_tenant_id FROM public.tenants t WHERE t.slug = p_tenant_slug;
  IF v_tenant_id IS NULL THEN RETURN; END IF;

  RETURN QUERY
  SELECT
    st.id,
    st.name,
    st.type_category,
    st.duration_minutes,
    st.base_price_cents,
    st.description
  FROM public.session_types st
  WHERE st.tenant_id = v_tenant_id
    AND st.is_active  = true
  ORDER BY st.type_category, st.name;
END;
$$;


ALTER FUNCTION "public"."get_public_session_types"("p_tenant_slug" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_public_tenant_info"("p_tenant_slug" "text") RETURNS TABLE("id" "uuid", "name" "text", "slug" "text", "brand_colors" "jsonb", "brand_logo_url" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  RETURN QUERY
  SELECT t.id, t.name, t.slug, t.brand_colors, t.brand_logo_url
  FROM   public.tenants t
  WHERE  t.slug = p_tenant_slug
  LIMIT  1;
END;
$$;


ALTER FUNCTION "public"."get_public_tenant_info"("p_tenant_slug" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_scoped_staff_checkin_roster"("p_start" timestamp with time zone, "p_end" timestamp with time zone) RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF auth.uid() IS NULL OR COALESCE(auth.jwt()->>'app_role','') NOT IN ('owner','admin','super_admin','coach')
    THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  IF p_start IS NULL OR p_end IS NULL OR p_end<=p_start OR p_end-p_start>interval '2 days'
    THEN RAISE EXCEPTION 'invalid_roster_range'; END IF;
  RETURN COALESCE((SELECT jsonb_agg(row_to_json(r) ORDER BY r.scheduled_start) FROM (
    SELECT b.id,b.location_id,b.kid_id,b.coach_id,b.actual_coach_id,b.scheduled_start,b.scheduled_end,b.cage_number,b.status,b.attended_at,
      k.first_name AS kid_first_name,k.last_name AS kid_last_name,
      c.first_name AS coach_first_name,c.last_name AS coach_last_name,
      ac.first_name AS actual_coach_first_name,ac.last_name AS actual_coach_last_name,
      st.name AS session_type_name,st.type_category,
      (SELECT m.status FROM public.memberships m WHERE m.kid_id=b.kid_id
        ORDER BY (m.status IN ('active','paused')) DESC,m.started_at DESC LIMIT 1) AS membership_status,
      (SELECT count(*) FROM public.assignments a WHERE a.kid_id=b.kid_id AND a.status='pending') AS pending_assignment_count
    FROM public.bookings b
    LEFT JOIN public.kids k ON k.id=b.kid_id
    LEFT JOIN public.coaches c ON c.id=b.coach_id
    LEFT JOIN public.coaches ac ON ac.id=b.actual_coach_id
    LEFT JOIN public.session_types st ON st.id=b.session_type_id
    WHERE b.scheduled_start>=p_start AND b.scheduled_start<p_end AND b.status<>'cancelled'
      AND public.can_manage_booking_location(b.tenant_id,b.location_id)
      AND (auth.jwt()->>'app_role'<>'coach' OR b.coach_id IS NULL OR EXISTS (
        SELECT 1 FROM public.coaches me WHERE me.user_id=auth.uid() AND me.tenant_id=b.tenant_id AND me.is_active
          AND (me.id=b.coach_id OR me.id=b.actual_coach_id OR me.capabilities->>'preset'='staff')))
  ) r),'[]'::jsonb);
END;
$$;


ALTER FUNCTION "public"."get_scoped_staff_checkin_roster"("p_start" timestamp with time zone, "p_end" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_staff_checkin_roster"("p_start" timestamp with time zone, "p_end" timestamp with time zone) RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT COALESCE(jsonb_agg(entry || CASE WHEN e.id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object(
    'camp_event_id',e.id,'camp_day_id',d.id,'offering_category',e.offering_category,
    'session_type_name',initcap(e.offering_category)||': '||e.name||' · Day '||d.day_number,
    'cage_number',d.cage_number) END ORDER BY entry->>'scheduled_start',entry->>'id'),'[]'::jsonb)
  FROM jsonb_array_elements(public.get_bookings_staff_checkin_roster(p_start,p_end)) entry
  LEFT JOIN public.camp_roster_entries r ON r.booking_id=(entry->>'id')::uuid
  LEFT JOIN public.camp_event_days d ON d.id=r.day_id
  LEFT JOIN public.camp_events e ON e.id=d.event_id;
$$;


ALTER FUNCTION "public"."get_staff_checkin_roster"("p_start" timestamp with time zone, "p_end" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_staff_coaching_records"("p_booking" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE b public.bookings%ROWTYPE;
BEGIN
  IF NOT COALESCE(public.can_access_coaching_booking(p_booking),false) THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  SELECT * INTO b FROM public.bookings WHERE id=p_booking;
  RETURN jsonb_build_object(
    'measurements',COALESCE((SELECT jsonb_agg(to_jsonb(m) ORDER BY recorded_on DESC,created_at DESC) FROM public.coaching_measurements m WHERE booking_id=b.id),'[]'::jsonb),
    'notes',COALESCE((SELECT jsonb_agg(to_jsonb(n) ORDER BY recorded_on DESC,created_at DESC) FROM public.private_lesson_notes n WHERE booking_id=b.id AND recorded_by=auth.uid()),'[]'::jsonb),
    'games',COALESCE((SELECT jsonb_agg(to_jsonb(g) ORDER BY game_date DESC,created_at DESC) FROM public.self_reported_games g WHERE kid_id=b.kid_id),'[]'::jsonb));
END;
$$;


ALTER FUNCTION "public"."get_staff_coaching_records"("p_booking" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."guard_booking_mutations"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE v_attendance boolean := COALESCE(current_setting('app.booking_attendance',true),'')='on';
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.actual_coach_id IS NOT NULL OR NEW.attended_at IS NOT NULL OR (NEW.status='completed' AND auth.jwt()->>'role' IS DISTINCT FROM 'service_role') THEN
      RAISE EXCEPTION 'attendance_rpc_required';
    END IF;
    RETURN NEW;
  END IF;
  IF auth.jwt()->>'role' IS DISTINCT FROM 'service_role' THEN
    IF NEW.status IS DISTINCT FROM OLD.status AND COALESCE(auth.jwt()->>'app_role','') IN ('owner','admin','super_admin','coach')
      AND NOT COALESCE(public.can_manage_booking_location(OLD.tenant_id,OLD.location_id),false)
    THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
    IF ROW(NEW.tenant_id,NEW.location_id,NEW.kid_id,NEW.coach_id,NEW.session_type_id,NEW.scheduled_start,NEW.scheduled_end,NEW.cage_number)
      IS DISTINCT FROM ROW(OLD.tenant_id,OLD.location_id,OLD.kid_id,OLD.coach_id,OLD.session_type_id,OLD.scheduled_start,OLD.scheduled_end,OLD.cage_number)
      AND (NOT COALESCE(public.can_manage_booking_location(OLD.tenant_id,OLD.location_id),false)
        OR NOT COALESCE(public.can_manage_booking_location(NEW.tenant_id,NEW.location_id),false)
        OR COALESCE(auth.jwt()->>'app_role','') NOT IN ('owner','admin','super_admin'))
    THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
    IF (NEW.status IS DISTINCT FROM OLD.status AND NEW.status<>'cancelled' OR NEW.attended_at IS DISTINCT FROM OLD.attended_at)
      AND NOT v_attendance THEN RAISE EXCEPTION 'attendance_rpc_required'; END IF;
  END IF;
  IF NEW.actual_coach_id IS DISTINCT FROM OLD.actual_coach_id THEN
    IF NOT v_attendance OR auth.uid() IS NULL THEN RAISE EXCEPTION 'instructor_rpc_required'; END IF;
    IF NEW.actual_coach_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.coaches c JOIN public.coach_locations cl ON cl.coach_id=c.id
      WHERE c.id=NEW.actual_coach_id AND c.tenant_id=NEW.tenant_id AND c.is_active AND cl.location_id=NEW.location_id
    ) THEN RAISE EXCEPTION 'instructor_not_eligible_at_location'; END IF;
    INSERT INTO public.booking_instructor_history(booking_id,tenant_id,location_id,previous_coach_id,actual_coach_id,actor_id,reason)
    VALUES(NEW.id,NEW.tenant_id,NEW.location_id,OLD.actual_coach_id,NEW.actual_coach_id,auth.uid(),
      COALESCE(NULLIF(current_setting('app.booking_instructor_reason',true),''),'Manual check-in'));
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."guard_booking_mutations"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."guard_camp_booking"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE v_category text;
BEGIN
  IF TG_OP='INSERT' THEN
    SELECT type_category INTO v_category FROM public.session_types WHERE id=NEW.session_type_id;
    IF v_category='group' AND (auth.jwt()->>'role' IS DISTINCT FROM 'service_role'
      OR COALESCE(current_setting('app.camp_fulfillment',true),'')<>'on') THEN
      RAISE EXCEPTION 'camp_or_clinic_event_workflow_required';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM public.camp_roster_entries WHERE booking_id=OLD.id) THEN
    IF NEW.status='cancelled' AND OLD.status<>'cancelled' THEN RAISE EXCEPTION 'camp_cancellation_policy_required'; END IF;
    IF ROW(NEW.tenant_id,NEW.location_id,NEW.kid_id,NEW.session_type_id,NEW.coach_id,NEW.scheduled_start,NEW.scheduled_end,NEW.cage_number)
      IS DISTINCT FROM ROW(OLD.tenant_id,OLD.location_id,OLD.kid_id,OLD.session_type_id,OLD.coach_id,OLD.scheduled_start,OLD.scheduled_end,OLD.cage_number)
      THEN RAISE EXCEPTION 'camp_schedule_locked'; END IF;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."guard_camp_booking"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."guard_camp_resource_configuration"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||OLD.tenant_id::text,0));
  IF (NOT NEW.is_active OR NEW.purpose NOT IN ('instruction','both')) AND EXISTS (
    SELECT 1 FROM public.camp_event_days d JOIN public.camp_events e ON e.id=d.event_id
    WHERE d.tenant_id=OLD.tenant_id AND d.location_id=OLD.location_id AND d.cage_number=OLD.cage_number
      AND d.ends_at>now() AND e.status<>'archived'
  ) THEN RAISE EXCEPTION 'resource_has_future_reservations'; END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."guard_camp_resource_configuration"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_new_user"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_tenant_slug         text;
  v_tenant_id           uuid;
  v_app_role            text;
  v_first_name          text;
  v_last_name           text;
  v_primary_location_id uuid;
BEGIN
  v_tenant_slug := NEW.raw_user_meta_data->>'tenant_slug';
  IF v_tenant_slug IS NULL OR v_tenant_slug = '' THEN
    RAISE EXCEPTION 'handle_new_user: tenant_slug missing from raw_user_meta_data';
  END IF;

  SELECT id INTO v_tenant_id FROM public.tenants WHERE slug = v_tenant_slug;
  IF v_tenant_id IS NULL THEN
    RAISE EXCEPTION 'handle_new_user: unknown tenant_slug %', v_tenant_slug;
  END IF;

  v_app_role := NEW.raw_user_meta_data->>'app_role';

  IF v_app_role = 'coach' THEN
    v_first_name := NEW.raw_user_meta_data->>'first_name';
    v_last_name  := NEW.raw_user_meta_data->>'last_name';
    IF v_first_name IS NULL OR v_first_name = ''
       OR v_last_name  IS NULL OR v_last_name  = '' THEN
      RAISE EXCEPTION
        'handle_new_user: app_role=coach requires first_name and last_name in raw_user_meta_data';
    END IF;

    INSERT INTO public.coaches (
      tenant_id,
      user_id,
      first_name,
      last_name,
      is_active
    ) VALUES (
      v_tenant_id,
      NEW.id,
      v_first_name,
      v_last_name,
      true
    );

  ELSIF v_app_role IN ('owner', 'admin', 'staff', 'instructor') THEN
    -- Portal-only roles: no row needed in families or coaches.
    -- The custom_access_token_hook resolves them from raw_user_meta_data.
    NULL;

  ELSE
    -- Default: parent / family.
    SELECT id
      INTO v_primary_location_id
      FROM public.locations
     WHERE tenant_id = v_tenant_id
     ORDER BY name ASC
     LIMIT 1;

    INSERT INTO public.families (
      tenant_id,
      parent_user_id,
      parent_first_name,
      parent_last_name,
      parent_phone,
      parent_email,
      primary_location_id
    ) VALUES (
      v_tenant_id,
      NEW.id,
      COALESCE(NEW.raw_user_meta_data->>'first_name', ''),
      COALESCE(NEW.raw_user_meta_data->>'last_name', ''),
      NEW.raw_user_meta_data->>'phone',
      NEW.email,
      v_primary_location_id
    );
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."handle_new_user"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_scheduling_resource_free"("p_tenant" "uuid", "p_location" "uuid", "p_cage" "text", "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_exclude_booking" "uuid" DEFAULT NULL::"uuid", "p_exclude_camp_day" "uuid" DEFAULT NULL::"uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
 SELECT is_scheduling_resource_free_without_lead_buffers(p_tenant,p_location,p_cage,p_start,p_end,p_exclude_booking,p_exclude_camp_day)
 AND NOT EXISTS(SELECT 1 FROM bookings b JOIN crm_lead_appointments a ON a.id=b.lead_appointment_id
   WHERE b.tenant_id=p_tenant AND b.location_id=p_location AND b.cage_number=p_cage
   AND b.id IS DISTINCT FROM p_exclude_booking AND b.status NOT IN ('cancelled','no_show')
   AND b.scheduled_start-make_interval(mins=>a.before_minutes)<p_end
   AND b.scheduled_end+make_interval(mins=>a.after_minutes)>p_start);
$$;


ALTER FUNCTION "public"."is_scheduling_resource_free"("p_tenant" "uuid", "p_location" "uuid", "p_cage" "text", "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_exclude_booking" "uuid", "p_exclude_camp_day" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_scheduling_resource_free_without_lead_buffers"("p_tenant" "uuid", "p_location" "uuid", "p_cage" "text", "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_exclude_booking" "uuid" DEFAULT NULL::"uuid", "p_exclude_camp_day" "uuid" DEFAULT NULL::"uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.tenant_id=p_tenant AND b.location_id=p_location
    AND b.cage_number=p_cage AND b.id IS DISTINCT FROM p_exclude_booking AND b.status NOT IN ('cancelled','no_show')
    AND b.scheduled_start<p_end AND b.scheduled_end>p_start)
  AND NOT EXISTS (SELECT 1 FROM public.camp_event_days d WHERE d.tenant_id=p_tenant AND d.location_id=p_location
    AND d.cage_number=p_cage AND d.id IS DISTINCT FROM p_exclude_camp_day
    AND d.starts_at<p_end AND d.ends_at>p_start
    AND EXISTS (SELECT 1 FROM public.camp_enrollments e WHERE e.event_id=d.event_id));
$$;


ALTER FUNCTION "public"."is_scheduling_resource_free_without_lead_buffers"("p_tenant" "uuid", "p_location" "uuid", "p_cage" "text", "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_exclude_booking" "uuid", "p_exclude_camp_day" "uuid") OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."booking_waitlist" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "session_slot_key" "text" NOT NULL,
    "kid_id" "uuid" NOT NULL,
    "family_id" "uuid" NOT NULL,
    "coach_id" "uuid" NOT NULL,
    "session_type_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "scheduled_start" timestamp with time zone NOT NULL,
    "scheduled_end" timestamp with time zone NOT NULL,
    "position" integer NOT NULL,
    "status" "text" DEFAULT 'waiting'::"text" NOT NULL,
    "notified_at" timestamp with time zone,
    "claim_deadline" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "claimed_booking_id" "uuid",
    CONSTRAINT "booking_waitlist_position_check" CHECK (("position" >= 1)),
    CONSTRAINT "booking_waitlist_status_check" CHECK (("status" = ANY (ARRAY['waiting'::"text", 'notified'::"text", 'claimed'::"text", 'expired'::"text", 'cancelled'::"text"])))
);


ALTER TABLE "public"."booking_waitlist" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."join_waitlist"("p_session_slot_key" "text", "p_coach_id" "uuid", "p_session_type_id" "uuid", "p_location_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_scheduled_end" timestamp with time zone) RETURNS "public"."booking_waitlist"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_family    public.families;
  v_kid       public.kids;
  v_tenant_id uuid;
  v_st        public.session_types;
  v_next_pos  int;
  v_existing  public.booking_waitlist;
  v_new       public.booking_waitlist;
BEGIN
  -- Resolve caller's family
  SELECT f.* INTO v_family
  FROM public.families f
  WHERE f.parent_user_id = auth.uid();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'no_family' USING ERRCODE = 'P0001';
  END IF;

  -- Resolve first kid (v0.5 single-kid-per-family assumption)
  SELECT k.* INTO v_kid
  FROM public.kids k
  WHERE k.family_id = v_family.id
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'no_kid' USING ERRCODE = 'P0001';
  END IF;

  v_tenant_id := v_family.tenant_id;

  -- Validate session type belongs to tenant and is group/cage
  SELECT st.* INTO v_st
  FROM public.session_types st
  WHERE st.id = p_session_type_id AND st.tenant_id = v_tenant_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'session_type_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_st.type_category = 'private' THEN
    RAISE EXCEPTION 'waitlist_not_available_for_private' USING ERRCODE = 'P0003';
  END IF;

  -- Verify coach, location, session_type all belong to this tenant
  IF NOT EXISTS (
    SELECT 1 FROM public.coaches WHERE id = p_coach_id AND tenant_id = v_tenant_id
  ) THEN
    RAISE EXCEPTION 'invalid_coach' USING ERRCODE = 'P0002';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.locations WHERE id = p_location_id AND tenant_id = v_tenant_id
  ) THEN
    RAISE EXCEPTION 'invalid_location' USING ERRCODE = 'P0002';
  END IF;

  -- Idempotency: return existing active entry for this family + slot
  SELECT bw.* INTO v_existing
  FROM public.booking_waitlist bw
  WHERE bw.tenant_id = v_tenant_id
    AND bw.session_slot_key = p_session_slot_key
    AND bw.family_id = v_family.id
    AND bw.status IN ('waiting', 'notified');

  IF FOUND THEN
    RETURN v_existing;
  END IF;

  -- Compute next position
  SELECT COALESCE(MAX(bw.position), 0) + 1 INTO v_next_pos
  FROM public.booking_waitlist bw
  WHERE bw.session_slot_key = p_session_slot_key
    AND bw.tenant_id = v_tenant_id
    AND bw.status IN ('waiting', 'notified');

  INSERT INTO public.booking_waitlist (
    tenant_id, session_slot_key, kid_id, family_id, coach_id,
    session_type_id, location_id, scheduled_start, scheduled_end,
    position, status
  ) VALUES (
    v_tenant_id, p_session_slot_key, v_kid.id, v_family.id, p_coach_id,
    p_session_type_id, p_location_id, p_scheduled_start, p_scheduled_end,
    v_next_pos, 'waiting'
  )
  RETURNING * INTO v_new;

  RETURN v_new;
END;
$$;


ALTER FUNCTION "public"."join_waitlist"("p_session_slot_key" "text", "p_coach_id" "uuid", "p_session_type_id" "uuid", "p_location_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_scheduled_end" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."leave_waitlist"("p_waitlist_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_entry     public.booking_waitlist;
  v_family_id uuid;
BEGIN
  -- Resolve caller's family
  SELECT f.id INTO v_family_id
  FROM public.families f
  WHERE f.parent_user_id = auth.uid();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'no_family' USING ERRCODE = 'P0001';
  END IF;

  -- Find and lock the entry
  SELECT bw.* INTO v_entry
  FROM public.booking_waitlist bw
  WHERE bw.id = p_waitlist_id
    AND bw.family_id = v_family_id
    AND bw.status IN ('waiting', 'notified')
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found_or_not_yours' USING ERRCODE = 'P0004';
  END IF;

  -- Mark cancelled
  UPDATE public.booking_waitlist
  SET status = 'cancelled', updated_at = now()
  WHERE id = p_waitlist_id;

  -- Re-number remaining active entries for the slot
  WITH ranked AS (
    SELECT id,
           ROW_NUMBER() OVER (ORDER BY created_at ASC) AS new_pos
    FROM public.booking_waitlist
    WHERE session_slot_key = v_entry.session_slot_key
      AND tenant_id = v_entry.tenant_id
      AND status IN ('waiting', 'notified')
  )
  UPDATE public.booking_waitlist bw
  SET position = r.new_pos, updated_at = now()
  FROM ranked r
  WHERE bw.id = r.id;
END;
$$;


ALTER FUNCTION "public"."leave_waitlist"("p_waitlist_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."mark_coach_message_viewed"("p_message_id" "uuid") RETURNS "void"
    LANGUAGE "sql"
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  UPDATE public.coach_messages
     SET viewed_at = now()
   WHERE id = p_message_id
     AND viewed_at IS NULL;
$$;


ALTER FUNCTION "public"."mark_coach_message_viewed"("p_message_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."mark_no_show"("p_booking_id" "uuid") RETURNS json
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT public.record_booking_attendance(p_booking_id,'noshow');
$$;


ALTER FUNCTION "public"."mark_no_show"("p_booking_id" "uuid") OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."orders" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "family_id" "uuid" NOT NULL,
    "kid_id" "uuid" NOT NULL,
    "product_id" "uuid" NOT NULL,
    "payment_method" "text" NOT NULL,
    "amount_paid_points" integer,
    "amount_paid_cents" integer,
    "stripe_payment_intent_id" "text",
    "status" "text" DEFAULT 'ordered'::"text" NOT NULL,
    "redemption_code" "text" NOT NULL,
    "fulfilled_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "fulfilled_by_user_id" "uuid",
    CONSTRAINT "orders_amount_paid_cents_check" CHECK ((("amount_paid_cents" IS NULL) OR ("amount_paid_cents" > 0))),
    CONSTRAINT "orders_amount_paid_points_check" CHECK ((("amount_paid_points" IS NULL) OR ("amount_paid_points" > 0))),
    CONSTRAINT "orders_card_amount_set" CHECK ((("payment_method" <> 'card'::"text") OR ("amount_paid_cents" IS NOT NULL))),
    CONSTRAINT "orders_payment_method_check" CHECK (("payment_method" = ANY (ARRAY['points'::"text", 'card'::"text"]))),
    CONSTRAINT "orders_points_amount_set" CHECK ((("payment_method" <> 'points'::"text") OR ("amount_paid_points" IS NOT NULL))),
    CONSTRAINT "orders_status_check" CHECK (("status" = ANY (ARRAY['ordered'::"text", 'fulfilled'::"text", 'cancelled'::"text", 'refunded'::"text"])))
);


ALTER TABLE "public"."orders" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."mark_redemption_fulfilled"("p_code" "text") RETURNS "public"."orders"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_user_id   uuid := auth.uid();
  v_app_role  text := auth.jwt() ->> 'app_role';
  v_jwt_tenant_id uuid;
  v_order     public.orders%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'mark_redemption_fulfilled: not authenticated' USING ERRCODE = '28000';
  END IF;
  IF v_app_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'mark_redemption_fulfilled: caller is not an admin' USING ERRCODE = '42501';
  END IF;

  v_jwt_tenant_id := NULLIF(auth.jwt() ->> 'tenant_id', '')::uuid;
  IF v_jwt_tenant_id IS NULL THEN
    RAISE EXCEPTION 'mark_redemption_fulfilled: missing tenant_id claim' USING ERRCODE = '28000';
  END IF;

  SELECT * INTO v_order FROM public.orders
    WHERE redemption_code = upper(btrim(p_code))
    FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'mark_redemption_fulfilled: code % not found', p_code USING ERRCODE = 'P0002';
  END IF;
  IF v_order.tenant_id <> v_jwt_tenant_id THEN
    RAISE EXCEPTION 'mark_redemption_fulfilled: tenant mismatch' USING ERRCODE = '42501';
  END IF;

  IF v_order.fulfilled_at IS NOT NULL THEN
    RETURN v_order;  -- idempotent re-tap on an already-fulfilled order
  END IF;

  -- Hard guards: this surface is points-only ordered redemptions. Card
  -- orders go through a separate Stripe flow (v0.5 deferred); cancelled
  -- / refunded orders are terminal. Refuse instead of mutating so a
  -- mistyped code never silently flips an unrelated order to fulfilled.
  IF v_order.payment_method <> 'points' THEN
    RAISE EXCEPTION 'mark_redemption_fulfilled: order % is %, only points redemptions can be fulfilled here',
      v_order.id, v_order.payment_method
      USING ERRCODE = 'P0001';
  END IF;
  IF v_order.status <> 'ordered' THEN
    RAISE EXCEPTION 'mark_redemption_fulfilled: order % status is %, expected ordered',
      v_order.id, v_order.status
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.orders
     SET status               = 'fulfilled',
         fulfilled_at         = now(),
         fulfilled_by_user_id = v_user_id
   WHERE id = v_order.id
   RETURNING * INTO v_order;

  RETURN v_order;
END;
$$;


ALTER FUNCTION "public"."mark_redemption_fulfilled"("p_code" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."mark_redemption_fulfilled_staff"("p_code" "text") RETURNS "public"."orders"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_role       text;
  v_tenant_id  uuid;
  v_user_id    uuid;
  v_order      public.orders%ROWTYPE;
BEGIN
  -- ── Role gate: must be a coach ─────────────────────────────────────────
  v_role := auth.jwt() ->> 'app_role';
  IF v_role IS DISTINCT FROM 'coach' THEN
    RAISE EXCEPTION 'mark_redemption_fulfilled_staff: caller is not a coach'
      USING ERRCODE = '42501';
  END IF;

  v_user_id   := auth.uid();
  v_tenant_id := (auth.jwt() ->> 'tenant_id')::uuid;

  -- ── Preset gate: must be staff ────────────────────────────────────────
  IF NOT EXISTS (
    SELECT 1 FROM public.coaches
     WHERE user_id    = v_user_id
       AND tenant_id  = v_tenant_id
       AND capabilities->>'preset' = 'staff'
  ) THEN
    RAISE EXCEPTION 'mark_redemption_fulfilled_staff: caller is not a staff coach'
      USING ERRCODE = '42501';
  END IF;

  -- ── Resolve code → order (FOR UPDATE to serialize concurrent taps) ────
  SELECT o.* INTO v_order
    FROM public.orders o
   WHERE o.redemption_code = upper(trim(p_code))
     AND o.tenant_id       = v_tenant_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'mark_redemption_fulfilled_staff: redemption code % not found in tenant',
      p_code
      USING ERRCODE = 'P0002';
  END IF;

  -- ── Idempotent re-tap ─────────────────────────────────────────────────
  IF v_order.fulfilled_at IS NOT NULL THEN
    RETURN v_order;
  END IF;

  -- ── Business guards ───────────────────────────────────────────────────
  IF v_order.payment_method <> 'points' THEN
    RAISE EXCEPTION 'mark_redemption_fulfilled_staff: order % is %, only points redemptions can be fulfilled here',
      v_order.id, v_order.payment_method
      USING ERRCODE = 'P0001';
  END IF;
  IF v_order.status <> 'ordered' THEN
    RAISE EXCEPTION 'mark_redemption_fulfilled_staff: order % status is %, expected ordered',
      v_order.id, v_order.status
      USING ERRCODE = 'P0001';
  END IF;

  -- ── Fulfill ───────────────────────────────────────────────────────────
  UPDATE public.orders
     SET status               = 'fulfilled',
         fulfilled_at         = now(),
         fulfilled_by_user_id = v_user_id
   WHERE id = v_order.id
  RETURNING * INTO v_order;

  RETURN v_order;
END;
$$;


ALTER FUNCTION "public"."mark_redemption_fulfilled_staff"("p_code" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."marketing_ad_account_can_manage"("p_location" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT
    auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1
        FROM public.locations l
       WHERE l.id = p_location
         AND (
           COALESCE(auth.jwt() ->> 'app_role', '') = 'super_admin'
           OR (
             COALESCE(auth.jwt() ->> 'app_role', '') = 'admin'
             AND l.tenant_id = NULLIF(auth.jwt() ->> 'tenant_id', '')::uuid
           )
           OR (
             COALESCE(auth.jwt() ->> 'app_role', '') = 'owner'
             AND l.tenant_id = NULLIF(auth.jwt() ->> 'tenant_id', '')::uuid
             AND (
               NOT EXISTS (
                 SELECT 1 FROM public.staff_locations sl WHERE sl.user_id = auth.uid()
               )
               OR EXISTS (
                 SELECT 1
                   FROM public.staff_locations sl
                  WHERE sl.user_id = auth.uid()
                    AND sl.location_id = l.id
               )
             )
           )
         )
    );
$$;


ALTER FUNCTION "public"."marketing_ad_account_can_manage"("p_location" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."marketing_ad_account_links_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  jwt_role text := COALESCE(auth.jwt() ->> 'app_role', '');
  request_role text := COALESCE(auth.jwt() ->> 'role', '');
BEGIN
  IF request_role = 'service_role' OR jwt_role IN ('super_admin', 'admin') THEN
    RETURN NEW;
  END IF;
  IF NEW.allow_shared IS TRUE
     OR (TG_OP = 'UPDATE' AND NEW.allow_shared IS DISTINCT FROM OLD.allow_shared) THEN
    RAISE EXCEPTION 'allow_shared can only be set by an admin'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."marketing_ad_account_links_guard"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."owns_coaching_athlete"("p_kid" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT auth.uid() IS NOT NULL AND auth.jwt()->>'app_role'='parent' AND EXISTS (
    SELECT 1 FROM public.kids k JOIN public.families f ON f.id=k.family_id
    WHERE k.id=p_kid AND f.parent_user_id=auth.uid() AND f.tenant_id=(auth.jwt()->>'tenant_id')::uuid
  );
$$;


ALTER FUNCTION "public"."owns_coaching_athlete"("p_kid" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."pause_marketing_sync"("p_seconds" integer) RETURNS "void"
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  update marketing_sync_control set pause_until=greatest(pause_until,
    now()+make_interval(secs=>greatest(60,least(p_seconds,86400)))) where id=true;
$$;


ALTER FUNCTION "public"."pause_marketing_sync"("p_seconds" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."pause_membership"("p_membership_id" "uuid", "p_pause_end" "date") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_caller_role   text;
  v_caller_id     uuid;
  v_caller_tenant text;
  v_mem           record;
  v_today         date := current_date;
  v_overlap_count int;
BEGIN
  v_caller_role   := auth.jwt() ->> 'app_role';
  v_caller_id     := auth.uid();
  v_caller_tenant := auth.jwt() ->> 'tenant_id';

  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'unauthorized');
  END IF;

  IF v_caller_role IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.families WHERE parent_user_id = v_caller_id LIMIT 1) THEN
      v_caller_role := 'parent';
    END IF;
  END IF;

  IF v_caller_role IS NULL OR v_caller_role NOT IN ('parent', 'owner', 'admin') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
  END IF;

  SELECT m.id, m.plan_type, m.status, m.tenant_id, m.family_id, f.parent_user_id
    INTO v_mem
    FROM public.memberships m
    JOIN public.families    f ON f.id = m.family_id
   WHERE m.id = p_membership_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found');
  END IF;

  IF v_caller_role = 'parent' THEN
    IF v_mem.parent_user_id <> v_caller_id THEN
      RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
    END IF;
  ELSE
    IF v_caller_tenant IS NULL OR v_mem.tenant_id::text <> v_caller_tenant THEN
      RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
    END IF;
  END IF;

  IF v_mem.plan_type <> 'eft' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_eft');
  END IF;
  IF v_mem.status = 'paused' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'already_paused');
  END IF;
  IF v_mem.status <> 'active' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_active');
  END IF;

  -- 6 days (not 7) to absorb up to 1 day of UTC-offset skew from the client.
  IF p_pause_end < v_today + 6 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'pause_too_short');
  END IF;
  IF p_pause_end > v_today + 91 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'pause_too_long');
  END IF;

  SELECT COUNT(*)
    INTO v_overlap_count
    FROM public.memberships
   WHERE family_id = v_mem.family_id
     AND id       <> p_membership_id
     AND status    = 'paused'
     AND pause_end >= v_today;

  IF v_overlap_count > 0 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'family_already_paused');
  END IF;

  UPDATE public.memberships
     SET status      = 'paused',
         pause_start = v_today,
         pause_end   = p_pause_end,
         paused_at   = now(),
         updated_at  = now()
   WHERE id = p_membership_id;

  RETURN jsonb_build_object('ok', true, 'pause_start', v_today, 'pause_end', p_pause_end);
END;
$$;


ALTER FUNCTION "public"."pause_membership"("p_membership_id" "uuid", "p_pause_end" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."publish_waiver_version"("p_tenant_id" "uuid", "p_body_text" "text", "p_effective_date" "date") RETURNS TABLE("new_id" "uuid", "new_version" integer, "new_effective_date" "date")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_next_version integer;
  v_new_id       uuid;
BEGIN
  IF p_body_text IS NULL OR trim(p_body_text) = '' THEN
    RAISE EXCEPTION 'body_text cannot be empty';
  END IF;

  -- Determine next version number.
  SELECT COALESCE(MAX(version), 0) + 1
    INTO v_next_version
    FROM public.waivers
   WHERE tenant_id = p_tenant_id;

  -- Step 1: deactivate the current active waiver (if any).
  UPDATE public.waivers
     SET is_active = false
   WHERE tenant_id = p_tenant_id
     AND is_active = true;

  -- Step 2: insert the new version as active.
  -- The UPDATE in step 1 has already released the unique slot, so this
  -- insert satisfies idx_waivers_one_active_per_tenant.
  INSERT INTO public.waivers (tenant_id, version, body_text, effective_date, is_active)
  VALUES (p_tenant_id, v_next_version, p_body_text, p_effective_date, true)
  RETURNING id INTO v_new_id;

  RETURN QUERY
  SELECT v_new_id, v_next_version, p_effective_date;
END;
$$;


ALTER FUNCTION "public"."publish_waiver_version"("p_tenant_id" "uuid", "p_body_text" "text", "p_effective_date" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."queue_due_marketing_reports"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare n integer;
begin
  update marketing_report_snapshots set state='queued'
    where state='idle' and last_viewed_at>now()-interval '24 hours'
      and last_success_at < now()-case when kind in ('series','ads-daily') then interval '1 hour' else interval '24 hours' end;
  get diagnostics n = row_count;
  return n;
end $$;


ALTER FUNCTION "public"."queue_due_marketing_reports"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."rate_coaching_lesson"("p_booking" "uuid", "p_score" integer, "p_comment" "text" DEFAULT ''::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE b public.bookings%ROWTYPE; r public.lesson_ratings%ROWTYPE;
BEGIN
  SELECT * INTO b FROM public.bookings WHERE id=p_booking FOR UPDATE;
  IF NOT FOUND OR NOT COALESCE(public.owns_coaching_athlete(b.kid_id),false) THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  IF b.status<>'completed' OR b.scheduled_end>now() OR b.actual_coach_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.session_types WHERE id=b.session_type_id AND lower(trim(name))='hitting lesson'
  ) THEN RAISE EXCEPTION 'lesson_not_eligible_for_rating'; END IF;
  IF p_score IS NULL OR p_score NOT BETWEEN 1 AND 5 OR p_comment IS NULL OR length(p_comment)>3000
    THEN RAISE EXCEPTION 'invalid_lesson_rating'; END IF;
  SELECT * INTO r FROM public.lesson_ratings WHERE booking_id=p_booking;
  IF FOUND THEN
    IF r.score<>p_score OR r.comment<>trim(p_comment) THEN RAISE EXCEPTION 'lesson_already_rated_no_edits'; END IF;
    RETURN to_jsonb(r);
  END IF;
  INSERT INTO public.lesson_ratings(booking_id,tenant_id,kid_id,recorded_by,submitted_coach_id,score,comment)
    VALUES(b.id,b.tenant_id,b.kid_id,auth.uid(),b.actual_coach_id,p_score,trim(p_comment)) RETURNING * INTO r;
  INSERT INTO public.coaching_audit(tenant_id,actor_id,action,record_id) VALUES(b.tenant_id,auth.uid(),'lesson_rated',b.id);
  RETURN to_jsonb(r);
END;
$$;


ALTER FUNCTION "public"."rate_coaching_lesson"("p_booking" "uuid", "p_score" integer, "p_comment" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."record_booking_attendance"("p_booking_id" "uuid", "p_action" "text", "p_actual_coach_id" "uuid" DEFAULT NULL::"uuid", "p_reason" "text" DEFAULT NULL::"text") RETURNS json
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  b public.bookings%ROWTYPE;
  v_category text;
  v_coach public.coaches%ROWTYPE;
  v_delta integer;
BEGIN
  SELECT * INTO b FROM public.bookings WHERE id=p_booking_id FOR UPDATE;
  IF NOT FOUND OR NOT COALESCE(public.can_manage_booking_location(b.tenant_id,b.location_id),false) THEN
    RAISE EXCEPTION 'PERMISSION_DENIED';
  END IF;
  IF p_action='correct' AND NOT public.can_correct_booking_instructor(b.tenant_id,b.location_id) THEN
    RAISE EXCEPTION 'PERMISSION_DENIED';
  END IF;
  IF auth.jwt()->>'app_role'='coach' THEN
    SELECT * INTO v_coach FROM public.coaches WHERE user_id=auth.uid() AND tenant_id=b.tenant_id AND is_active;
    IF v_coach.id IS NULL OR (v_coach.capabilities->>'preset' IS DISTINCT FROM 'staff'
      AND b.coach_id IS NOT NULL AND b.coach_id<>v_coach.id AND b.actual_coach_id IS DISTINCT FROM v_coach.id) THEN
      RAISE EXCEPTION 'PERMISSION_DENIED';
    END IF;
  END IF;
  SELECT type_category INTO v_category FROM public.session_types WHERE id=b.session_type_id;
  PERFORM set_config('app.booking_attendance','on',true);
  PERFORM set_config('app.booking_instructor_reason',COALESCE(NULLIF(trim(p_reason),''),'Manual check-in'),true);
  IF p_action='checkin' THEN
    IF b.status='completed' THEN
      IF p_actual_coach_id IS DISTINCT FROM b.actual_coach_id THEN RAISE EXCEPTION 'use_instructor_correction'; END IF;
      PERFORM set_config('app.booking_attendance','off',true);
      RETURN row_to_json(b);
    END IF;
    IF b.status NOT IN ('pending','confirmed') THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
    IF v_category<>'cage' AND p_actual_coach_id IS NULL THEN RAISE EXCEPTION 'actual_instructor_required'; END IF;
    UPDATE public.bookings SET status='completed',attended_at=now(),actual_coach_id=p_actual_coach_id
      WHERE id=b.id RETURNING * INTO b;
    IF NOT EXISTS (SELECT 1 FROM public.sessions WHERE booking_id=b.id) THEN
      INSERT INTO public.sessions(tenant_id,kid_id,coach_id,booking_id,capture_source,started_at,ended_at)
      VALUES(b.tenant_id,b.kid_id,b.actual_coach_id,b.id,'none',b.scheduled_start,b.scheduled_end);
    END IF;
  ELSIF p_action='correct' THEN
    IF b.status<>'completed' OR p_actual_coach_id IS NULL OR NULLIF(trim(p_reason),'') IS NULL THEN
      RAISE EXCEPTION 'completed_booking_instructor_and_reason_required';
    END IF;
    UPDATE public.bookings SET actual_coach_id=p_actual_coach_id WHERE id=b.id RETURNING * INTO b;
    UPDATE public.sessions SET coach_id=b.actual_coach_id WHERE booking_id=b.id;
  ELSIF p_action='noshow' THEN
    IF b.status='no_show' THEN
      PERFORM set_config('app.booking_attendance','off',true);
      RETURN row_to_json(b);
    END IF;
    IF b.status NOT IN ('pending','confirmed') THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
    UPDATE public.bookings SET status='no_show',attended_at=NULL WHERE id=b.id RETURNING * INTO b;
  ELSIF p_action='undo' THEN
    IF b.status<>'completed' THEN RAISE EXCEPTION 'NOT_CHECKED_IN'; END IF;
    IF b.attended_at IS NULL OR b.attended_at<now()-interval '5 minutes' THEN RAISE EXCEPTION 'UNDO_WINDOW_EXPIRED'; END IF;
    PERFORM set_config('app.booking_instructor_reason','Check-in undone',true);
    UPDATE public.bookings SET status='confirmed',attended_at=NULL,actual_coach_id=NULL WHERE id=b.id RETURNING * INTO b;
    DELETE FROM public.sessions WHERE booking_id=b.id;
    SELECT sum(delta) INTO v_delta FROM public.points_ledger
      WHERE kid_id=b.kid_id AND reference_type='booking' AND reference_id=b.id
        AND reason IN ('weekly_visit_bonus','session_attended');
    IF v_delta IS NOT NULL THEN
      DELETE FROM public.points_ledger
        WHERE kid_id=b.kid_id AND reference_type='booking' AND reference_id=b.id
          AND reason IN ('weekly_visit_bonus','session_attended');
      UPDATE public.kids SET points_balance=GREATEST(0,points_balance-v_delta) WHERE id=b.kid_id;
    END IF;
  ELSE RAISE EXCEPTION 'invalid_attendance_action';
  END IF;
  PERFORM set_config('app.booking_attendance','off',true);
  RETURN row_to_json(b);
END;
$$;


ALTER FUNCTION "public"."record_booking_attendance"("p_booking_id" "uuid", "p_action" "text", "p_actual_coach_id" "uuid", "p_reason" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."record_training_view"("p_video_id" "uuid", "p_kid_id" "uuid") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_tenant_id   uuid;
  v_kid_tenant  uuid;
  v_caller_role text := (auth.jwt() ->> 'app_role');
  v_caller_tnt  uuid := (auth.jwt() ->> 'tenant_id')::uuid;
  v_recent      boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '28000';
  END IF;

  SELECT tv.tenant_id INTO v_tenant_id
  FROM public.training_videos tv
  WHERE tv.id = p_video_id
    AND tv.published_at IS NOT NULL;
  IF v_tenant_id IS NULL THEN
    RAISE EXCEPTION 'training video not found or unpublished' USING ERRCODE = '42704';
  END IF;
  IF v_tenant_id <> v_caller_tnt THEN
    RAISE EXCEPTION 'cross-tenant access denied' USING ERRCODE = '42501';
  END IF;

  -- Parent: kid must belong to caller's family. Admin: kid must be in tenant.
  SELECT f.tenant_id INTO v_kid_tenant
  FROM public.kids k
  JOIN public.families f ON f.id = k.family_id
  WHERE k.id = p_kid_id
    AND (
      v_caller_role = 'admin'
      OR f.parent_user_id = auth.uid()
    );
  IF v_kid_tenant IS NULL THEN
    RAISE EXCEPTION 'kid not found or not owned by caller' USING ERRCODE = '42501';
  END IF;
  IF v_kid_tenant <> v_caller_tnt THEN
    RAISE EXCEPTION 'cross-tenant access denied' USING ERRCODE = '42501';
  END IF;

  -- Server-side per-session dedupe: skip if this kid already logged a
  -- view for this video in the last 30 minutes.
  SELECT EXISTS (
    SELECT 1 FROM public.training_video_views v
    WHERE v.training_video_id = p_video_id
      AND v.kid_id = p_kid_id
      AND v.viewed_at > now() - interval '30 minutes'
  ) INTO v_recent;
  IF v_recent THEN
    RETURN false;
  END IF;

  INSERT INTO public.training_video_views (tenant_id, training_video_id, kid_id)
  VALUES (v_tenant_id, p_video_id, p_kid_id);

  UPDATE public.training_videos
     SET view_count = view_count + 1
   WHERE id = p_video_id;

  RETURN true;
END;
$$;


ALTER FUNCTION "public"."record_training_view"("p_video_id" "uuid", "p_kid_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."record_training_view"("p_video_id" "uuid", "p_kid_id" "uuid") IS 'View logger for training_videos with server-side per-session dedupe (v0.7 task #121 follow-up). Returns true on first view in a 30-minute window, false on subsequent calls — view_count increments AT MOST ONCE per (kid, video) per window regardless of client retries.';



CREATE OR REPLACE FUNCTION "public"."redeem_reward_for_kid"("p_kid_id" "uuid", "p_product_id" "uuid") RETURNS TABLE("order_id" "uuid", "redemption_code" "text", "new_balance" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_user_id        uuid := auth.uid();
  v_jwt_tenant_id  uuid;
  v_kid            public.kids%ROWTYPE;
  v_family         public.families%ROWTYPE;
  v_product        public.products%ROWTYPE;
  v_new_balance    int;
  v_code           text;
  v_attempts       int := 0;
  v_order_id       uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'redeem_reward_for_kid: not authenticated' USING ERRCODE = '28000';
  END IF;

  v_jwt_tenant_id := NULLIF(auth.jwt() ->> 'tenant_id', '')::uuid;
  IF v_jwt_tenant_id IS NULL THEN
    RAISE EXCEPTION 'redeem_reward_for_kid: missing tenant_id claim' USING ERRCODE = '28000';
  END IF;

  -- Lock the kid row for update; resolves the family via the FK.
  SELECT * INTO v_kid
    FROM public.kids
   WHERE id = p_kid_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'redeem_reward_for_kid: kid % not found', p_kid_id USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_family
    FROM public.families
   WHERE id = v_kid.family_id;

  IF v_family.parent_user_id <> v_user_id THEN
    RAISE EXCEPTION 'redeem_reward_for_kid: kid does not belong to caller' USING ERRCODE = '42501';
  END IF;

  IF v_family.tenant_id <> v_jwt_tenant_id THEN
    RAISE EXCEPTION 'redeem_reward_for_kid: tenant mismatch' USING ERRCODE = '42501';
  END IF;

  -- Lock the product row to prevent inventory race.
  SELECT * INTO v_product
    FROM public.products
   WHERE id = p_product_id
     AND tenant_id = v_jwt_tenant_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'redeem_reward_for_kid: product % not found', p_product_id USING ERRCODE = 'P0002';
  END IF;

  IF NOT v_product.is_active THEN
    RAISE EXCEPTION 'redeem_reward_for_kid: product is inactive' USING ERRCODE = 'P0001';
  END IF;

  IF NOT v_product.is_redeemable OR v_product.points_cost IS NULL THEN
    RAISE EXCEPTION 'redeem_reward_for_kid: product not redeemable for points' USING ERRCODE = 'P0001';
  END IF;

  IF v_product.inventory_count IS NOT NULL AND v_product.inventory_count <= 0 THEN
    RAISE EXCEPTION 'redeem_reward_for_kid: product is sold out' USING ERRCODE = 'P0001';
  END IF;

  IF v_kid.points_balance < v_product.points_cost THEN
    RAISE EXCEPTION 'redeem_reward_for_kid: insufficient points (have %, need %)',
      v_kid.points_balance, v_product.points_cost
      USING ERRCODE = 'P0001';
  END IF;

  -- Generate a unique redemption code; retry on the (vanishingly rare) collision.
  -- NOTE: orders.redemption_code is table-qualified to avoid 42702 ambiguity with
  -- the RETURNS TABLE output variable of the same name.
  LOOP
    v_attempts := v_attempts + 1;
    v_code := public.gen_redemption_code();
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.orders WHERE orders.redemption_code = v_code);
    IF v_attempts > 8 THEN
      RAISE EXCEPTION 'redeem_reward_for_kid: failed to generate unique code' USING ERRCODE = 'P0001';
    END IF;
  END LOOP;

  v_new_balance := v_kid.points_balance - v_product.points_cost;

  -- 1) Decrement the balance.
  UPDATE public.kids
     SET points_balance = v_new_balance
   WHERE id = v_kid.id;

  -- 2) Decrement inventory if it's tracked.
  IF v_product.inventory_count IS NOT NULL THEN
    UPDATE public.products
       SET inventory_count = v_product.inventory_count - 1
     WHERE id = v_product.id;
  END IF;

  -- 3) Insert the order.
  INSERT INTO public.orders (
    tenant_id, family_id, kid_id, product_id,
    payment_method, amount_paid_points,
    status, redemption_code
  ) VALUES (
    v_jwt_tenant_id, v_family.id, v_kid.id, v_product.id,
    'points', v_product.points_cost,
    'ordered', v_code
  )
  RETURNING id INTO v_order_id;

  -- 4) Insert the ledger entry.
  INSERT INTO public.points_ledger (
    tenant_id, kid_id, delta, reason, reference_type, reference_id, balance_after, note
  ) VALUES (
    v_jwt_tenant_id, v_kid.id, -v_product.points_cost, 'redemption', 'order', v_order_id,
    v_new_balance, v_product.name
  );

  order_id := v_order_id;
  redemption_code := v_code;
  new_balance := v_new_balance;
  RETURN NEXT;
END;
$$;


ALTER FUNCTION "public"."redeem_reward_for_kid"("p_kid_id" "uuid", "p_product_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."register_device_token"("p_expo_push_token" "text", "p_platform" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user_id    uuid := auth.uid();
  v_tenant_id  uuid := NULLIF(auth.jwt() ->> 'tenant_id', '')::uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'register_device_token: not authenticated' USING ERRCODE = '28000';
  END IF;
  IF v_tenant_id IS NULL THEN
    RAISE EXCEPTION 'register_device_token: missing tenant_id claim' USING ERRCODE = '28000';
  END IF;
  IF p_expo_push_token IS NULL OR length(p_expo_push_token) = 0 THEN
    RAISE EXCEPTION 'register_device_token: empty token' USING ERRCODE = '22023';
  END IF;
  IF p_platform NOT IN ('ios', 'android', 'web') THEN
    RAISE EXCEPTION 'register_device_token: invalid platform' USING ERRCODE = '22023';
  END IF;

  -- Reassign: drop any rows for this token belonging to a different user.
  -- Runs as DEFINER so RLS does not block the cross-user delete; safe
  -- because we key strictly on the (token, !=current user) tuple.
  DELETE FROM public.device_tokens
   WHERE expo_push_token = p_expo_push_token
     AND user_id <> v_user_id;

  -- Upsert the current owner. Conflict target matches the table's
  -- UNIQUE (user_id, expo_push_token) constraint.
  INSERT INTO public.device_tokens
    (user_id, tenant_id, expo_push_token, platform, last_seen_at)
  VALUES
    (v_user_id, v_tenant_id, p_expo_push_token, p_platform, now())
  ON CONFLICT (user_id, expo_push_token) DO UPDATE
    SET tenant_id    = EXCLUDED.tenant_id,
        platform     = EXCLUDED.platform,
        last_seen_at = now();
END;
$$;


ALTER FUNCTION "public"."register_device_token"("p_expo_push_token" "text", "p_platform" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."register_device_token"("p_expo_push_token" "text", "p_platform" "text") IS 'Idempotently register the caller''s Expo push token in
public.device_tokens. SECURITY DEFINER so the cross-user
reassignment delete bypasses RLS, but user_id + tenant_id are
read from auth.uid() / auth.jwt() — never from caller input —
so a client cannot impersonate another user. Replaces the
client-side DELETE+upsert pattern, which RLS made into a silent
no-op. See task #93.';



CREATE OR REPLACE FUNCTION "public"."remove_booking_capacity_override"("p_override_id" "uuid", "p_reason" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE v_old public.scheduling_capacity_overrides%ROWTYPE;
BEGIN
  SELECT * INTO v_old FROM public.scheduling_capacity_overrides WHERE id=p_override_id;
  IF NOT FOUND OR NOT COALESCE(public.can_override_booking_capacity(v_old.tenant_id,v_old.location_id),false)
    THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  IF NULLIF(trim(p_reason),'') IS NULL OR length(p_reason)>2000 THEN RAISE EXCEPTION 'reason_required'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||v_old.tenant_id::text,0));
  SELECT * INTO v_old FROM public.scheduling_capacity_overrides WHERE id=p_override_id FOR UPDATE;
  IF NOT v_old.is_active THEN RETURN; END IF;
  UPDATE public.scheduling_capacity_overrides SET is_active=false,updated_by=auth.uid(),updated_at=now() WHERE id=p_override_id;
  IF v_old.ends_at>now() AND NOT public.booking_capacity_has_room(v_old.tenant_id,v_old.location_id,
    v_old.category='rental',greatest(v_old.starts_at,now()),v_old.ends_at,NULL,0)
    THEN RAISE EXCEPTION 'capacity_below_existing_reservations'; END IF;
  INSERT INTO public.scheduling_override_history
    (override_id,tenant_id,location_id,category,starts_at,ends_at,previous_capacity,new_capacity,actor_id,reason)
    VALUES(v_old.id,v_old.tenant_id,v_old.location_id,v_old.category,v_old.starts_at,v_old.ends_at,
      v_old.capacity,NULL,auth.uid(),trim(p_reason));
END;
$$;


ALTER FUNCTION "public"."remove_booking_capacity_override"("p_override_id" "uuid", "p_reason" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."request_marketing_report"("p_key" "text", "p_account" "text", "p_kind" "text", "p_from" "date" DEFAULT NULL::"date", "p_to" "date" DEFAULT NULL::"date", "p_parent" "text" DEFAULT NULL::"text", "p_refresh" boolean DEFAULT false) RETURNS "public"."marketing_report_snapshots"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare r public.marketing_report_snapshots;
begin
  insert into marketing_report_snapshots(cache_key,account_id,kind,range_from,range_to,parent_id,last_requested_at)
    values(p_key,p_account,p_kind,p_from,p_to,p_parent,now())
    on conflict(cache_key) do nothing;
  select * into r from marketing_report_snapshots where cache_key=p_key for update;
  if r.account_id <> p_account or r.kind <> p_kind or r.parent_id is distinct from p_parent then
    raise exception 'Snapshot identity mismatch';
  end if;
  update marketing_report_snapshots set last_viewed_at=now() where cache_key=p_key;
  if r.state <> 'running' and r.next_attempt_at <= now() and (
    r.payload is null or r.range_from > p_from or r.range_to < p_to or
    r.last_success_at < now() - case when p_kind in ('profile','creatives')
      or (p_kind not in ('series','ads-daily') and p_to < current_date-28)
      then interval '24 hours' else interval '1 hour' end or
    (p_refresh and r.last_success_at < now()-interval '5 minutes'
      and r.last_requested_at < now()-interval '5 minutes')
  ) then
    update marketing_report_snapshots set state='queued',
      range_from=least(range_from,p_from),range_to=greatest(range_to,p_to),
      last_requested_at=now()
      where cache_key=p_key;
  end if;
  select * into r from marketing_report_snapshots where cache_key=p_key;
  return r;
end $$;


ALTER FUNCTION "public"."request_marketing_report"("p_key" "text", "p_account" "text", "p_kind" "text", "p_from" "date", "p_to" "date", "p_parent" "text", "p_refresh" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."require_booking_cancellation_policy"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF NEW.status='cancelled' AND OLD.status IS DISTINCT FROM NEW.status
    AND auth.jwt()->>'role' IS DISTINCT FROM 'service_role'
    AND COALESCE(current_setting('app.booking_cancellation',true),'')<>'on'
    THEN RAISE EXCEPTION 'cancellation_rpc_required'; END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."require_booking_cancellation_policy"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."require_booking_resource"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE v_category text;
BEGIN
  IF TG_OP='UPDATE' AND ROW(NEW.tenant_id,NEW.location_id,NEW.session_type_id,NEW.scheduled_start,NEW.scheduled_end,NEW.cage_number)
    IS NOT DISTINCT FROM ROW(OLD.tenant_id,OLD.location_id,OLD.session_type_id,OLD.scheduled_start,OLD.scheduled_end,OLD.cage_number)
    AND NOT (OLD.status IN ('cancelled','no_show') AND NEW.status NOT IN ('cancelled','no_show')) THEN RETURN NEW; END IF;
  IF NEW.status IN ('cancelled','no_show') THEN RETURN NEW; END IF;
  SELECT type_category INTO v_category FROM public.session_types WHERE id=NEW.session_type_id AND tenant_id=NEW.tenant_id;
  IF v_category='cage' AND NEW.cage_number IS NULL
    AND current_setting('app.booking_friend_resources',true)='on' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||NEW.tenant_id::text,0));
    SELECT r.cage_number INTO NEW.cage_number FROM public.scheduling_resources r
      WHERE r.tenant_id=NEW.tenant_id AND r.location_id=NEW.location_id AND r.is_active
        AND r.purpose IN ('rental','both')
        AND public.is_scheduling_resource_free(NEW.tenant_id,NEW.location_id,r.cage_number,
          NEW.scheduled_start,NEW.scheduled_end,NEW.id,NULL)
      ORDER BY r.cage_number LIMIT 1;
    IF NEW.cage_number IS NULL THEN RAISE EXCEPTION 'rental_resource_not_available'; END IF;
  END IF;
  IF v_category='cage' AND NEW.cage_number IS NULL THEN RAISE EXCEPTION 'rental_cage_required'; END IF;
  IF NEW.cage_number IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||NEW.tenant_id::text,0));
    IF NOT public.is_scheduling_resource_free(NEW.tenant_id,NEW.location_id,NEW.cage_number,
      NEW.scheduled_start,NEW.scheduled_end,NEW.id,NULL) THEN RAISE EXCEPTION 'resource_not_available'; END IF;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."require_booking_resource"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."restore_session_credit"("p_booking_id" "uuid") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_role            text;
  v_kid_id          uuid;
  v_tenant_id       uuid;
  v_booking_status  text;
  v_scheduled_start timestamptz;
  v_already_done    boolean;
  v_membership_id   uuid;
  v_sessions_total  integer;
  v_new_remaining   integer;
  v_spw             integer;
  v_weekly_used     integer;
  v_period_start    date;
  v_new_weekly_used integer;
BEGIN
  v_role := auth.jwt() ->> 'app_role';

  SELECT kid_id, tenant_id, status, scheduled_start, session_credit_restored
  INTO   v_kid_id, v_tenant_id, v_booking_status, v_scheduled_start, v_already_done
  FROM   public.bookings
  WHERE  id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking_not_found' USING ERRCODE = 'P0001';
  END IF;

  IF v_role <> 'super_admin'
     AND (auth.jwt() ->> 'tenant_id')::uuid IS DISTINCT FROM v_tenant_id
  THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
  END IF;

  IF v_role = 'parent' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM   public.kids k
      JOIN   public.families f ON f.id = k.family_id
      WHERE  k.id             = v_kid_id
        AND  f.parent_user_id = auth.uid()
        AND  f.tenant_id      = v_tenant_id
    ) THEN
      RAISE EXCEPTION 'access_denied' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF v_booking_status <> 'cancelled' THEN
    RAISE EXCEPTION 'booking_not_cancelled' USING ERRCODE = 'P0001';
  END IF;

  IF v_scheduled_start <= (now() - interval '10 minutes') THEN
    RAISE EXCEPTION 'session_already_started' USING ERRCODE = 'P0001';
  END IF;

  IF v_already_done THEN
    RETURN -2;
  END IF;

  UPDATE public.bookings
  SET    session_credit_restored = true
  WHERE  id = p_booking_id;

  -- ── OTC restore ──────────────────────────────────────────────────────────
  SELECT id, sessions_total
  INTO   v_membership_id, v_sessions_total
  FROM   public.memberships
  WHERE  kid_id    = v_kid_id
    AND  tenant_id = v_tenant_id
    AND  plan_type = 'otc'
    AND  status    = 'active'
    AND  sessions_remaining IS NOT NULL
  ORDER BY started_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    UPDATE public.memberships
    SET    sessions_remaining = LEAST(
             sessions_remaining + 1,
             COALESCE(v_sessions_total, sessions_remaining + 1)
           ),
           updated_at = now()
    WHERE  id = v_membership_id
    RETURNING sessions_remaining INTO v_new_remaining;
    RETURN v_new_remaining;
  END IF;

  -- ── EFT weekly restore ───────────────────────────────────────────────────
  SELECT id, sessions_per_week, weekly_sessions_used, weekly_period_start
  INTO   v_membership_id, v_spw, v_weekly_used, v_period_start
  FROM   public.memberships
  WHERE  kid_id            = v_kid_id
    AND  tenant_id         = v_tenant_id
    AND  plan_type         = 'eft'
    AND  status            = 'active'
    AND  sessions_per_week IS NOT NULL
  ORDER BY started_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    -- Only restore within the current week; if the booking was in a prior
    -- week's period, the counter was already reset by cron — no-op.
    IF v_period_start IS NOT NULL
       AND v_period_start >= date_trunc('week', current_date)::date
    THEN
      v_new_weekly_used := GREATEST(0, v_weekly_used - 1);
      UPDATE public.memberships
      SET    weekly_sessions_used = v_new_weekly_used,
             updated_at           = now()
      WHERE  id = v_membership_id;
      RETURN GREATEST(0, v_spw - v_new_weekly_used);
    END IF;
    -- Period already rolled — nothing to restore
    RETURN -1;
  END IF;

  -- No tracked membership
  RETURN -1;
END;
$$;


ALTER FUNCTION "public"."restore_session_credit"("p_booking_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."resume_membership"("p_membership_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_caller_role   text;
  v_caller_id     uuid;
  v_caller_tenant text;
  v_mem           record;
BEGIN
  v_caller_role   := auth.jwt() ->> 'app_role';
  v_caller_id     := auth.uid();
  v_caller_tenant := auth.jwt() ->> 'tenant_id';

  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'unauthorized');
  END IF;

  IF v_caller_role IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.families WHERE parent_user_id = v_caller_id LIMIT 1) THEN
      v_caller_role := 'parent';
    END IF;
  END IF;

  IF v_caller_role IS NULL OR v_caller_role NOT IN ('parent', 'owner', 'admin') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
  END IF;

  SELECT m.id, m.status, m.tenant_id, f.parent_user_id
    INTO v_mem
    FROM public.memberships m
    JOIN public.families    f ON f.id = m.family_id
   WHERE m.id = p_membership_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found');
  END IF;

  IF v_caller_role = 'parent' THEN
    IF v_mem.parent_user_id <> v_caller_id THEN
      RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
    END IF;
  ELSE
    IF v_caller_tenant IS NULL OR v_mem.tenant_id::text <> v_caller_tenant THEN
      RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
    END IF;
  END IF;

  IF v_mem.status <> 'paused' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_paused');
  END IF;

  UPDATE public.memberships
     SET status      = 'active',
         pause_start = NULL,
         pause_end   = NULL,
         paused_at   = NULL,
         updated_at  = now()
   WHERE id     = p_membership_id
     AND status = 'paused';

  RETURN jsonb_build_object('ok', true);
END;
$$;


ALTER FUNCTION "public"."resume_membership"("p_membership_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."retention_capture_family"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    INSERT INTO public.retention_segment_history(tenant_id,kid_id,location_id,source,state)
    SELECT OLD.tenant_id,k.id,NULL,'cross_tenant_move_unknown','{}'::jsonb
    FROM public.kids k WHERE k.family_id = NEW.id;
  END IF;
  IF NEW.primary_location_id IS NOT DISTINCT FROM OLD.primary_location_id
    AND NEW.tenant_id IS NOT DISTINCT FROM OLD.tenant_id THEN RETURN NEW; END IF;
  INSERT INTO public.retention_segment_history(tenant_id,kid_id,location_id,source,state)
  SELECT NEW.tenant_id,k.id,
    CASE WHEN EXISTS (SELECT 1 FROM public.locations WHERE id=NEW.primary_location_id AND tenant_id=NEW.tenant_id)
      THEN NEW.primary_location_id ELSE NULL END,
    'family_location_change',public.retention_segment_state(to_jsonb(k))
  FROM public.kids k WHERE k.family_id = NEW.id;
  RETURN NEW;
END $$;


ALTER FUNCTION "public"."retention_capture_family"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."retention_capture_kid"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE f record;
BEGIN
  IF TG_OP = 'UPDATE'
    AND public.retention_segment_state(to_jsonb(NEW)) = public.retention_segment_state(to_jsonb(OLD))
    AND NEW.family_id = OLD.family_id THEN RETURN NEW; END IF;
  SELECT tenant_id, primary_location_id INTO f FROM public.families WHERE id = NEW.family_id;
  IF FOUND THEN
    INSERT INTO public.retention_segment_history(tenant_id,kid_id,location_id,source,state)
    VALUES (f.tenant_id,NEW.id,
      CASE WHEN EXISTS (SELECT 1 FROM public.locations WHERE id=f.primary_location_id AND tenant_id=f.tenant_id)
        THEN f.primary_location_id ELSE NULL END,
      lower(TG_OP),public.retention_segment_state(to_jsonb(NEW)));
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION "public"."retention_capture_kid"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."retention_capture_location"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- Freeze the reporting timezone, not the operational location settings.
    -- A new reporting-zone version needs explicit policy approval.
    RETURN NEW;
  END IF;
  INSERT INTO public.retention_reporting_locations(id,tenant_id,name,timezone)
  VALUES (NEW.id,NEW.tenant_id,NEW.name,NEW.timezone);
  INSERT INTO public.retention_coverage(tenant_id) VALUES (NEW.tenant_id) ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;


ALTER FUNCTION "public"."retention_capture_location"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."retention_capture_membership"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE j jsonb; s jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN j := to_jsonb(OLD); ELSE j := to_jsonb(NEW); END IF;
  s := public.retention_membership_state(j);
  IF TG_OP = 'UPDATE' AND s = public.retention_membership_state(to_jsonb(OLD))
    AND NEW.tenant_id = OLD.tenant_id AND NEW.kid_id = OLD.kid_id THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND (NEW.tenant_id <> OLD.tenant_id OR NEW.kid_id <> OLD.kid_id) THEN
    INSERT INTO public.retention_membership_history(tenant_id,membership_id,kid_id,source,state)
    VALUES (OLD.tenant_id,OLD.id,OLD.kid_id,'identity_change',public.retention_membership_state(to_jsonb(OLD)) || '{"deleted":true}');
  END IF;
  IF TG_OP = 'DELETE' THEN s := s || '{"deleted":true}'; END IF;
  INSERT INTO public.retention_membership_history(tenant_id,membership_id,kid_id,source,state)
  VALUES ((j->>'tenant_id')::uuid,(j->>'id')::uuid,(j->>'kid_id')::uuid,lower(TG_OP),s);
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;


ALTER FUNCTION "public"."retention_capture_membership"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."retention_immutable"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN RAISE EXCEPTION 'Retention evidence is append-only; use a reviewed privacy or correction migration'; END $$;


ALTER FUNCTION "public"."retention_immutable"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."retention_membership_state"("j" "jsonb") RETURNS "jsonb"
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT jsonb_build_object(
    'status', j->'status', 'started_at', j->'started_at',
    'cancelled_at', j->'cancelled_at', 'cancel_effective_at', j->'cancel_effective_at',
    'expires_at', j->'expires_at'
  )
$$;


ALTER FUNCTION "public"."retention_membership_state"("j" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."retention_segment_state"("j" "jsonb") RETURNS "jsonb"
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT jsonb_build_object(
    'division', CASE WHEN j->>'age_group' = 'HS' THEN 'High School' ELSE j->>'age_group' END,
    'sport', j->'sport', 'gender', j->'gender', 'competition', j->'competition'
  )
$$;


ALTER FUNCTION "public"."retention_segment_state"("j" "jsonb") OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."assignments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "kid_id" "uuid" NOT NULL,
    "family_id" "uuid" NOT NULL,
    "coach_user_id" "uuid" NOT NULL,
    "title" "text" NOT NULL,
    "description" "text",
    "drill_video_id" "uuid",
    "duration_estimate_minutes" integer,
    "due_date" "date",
    "point_reward" integer DEFAULT 25 NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "submitted_at" timestamp with time zone,
    "submitted_video_url" "text",
    "reviewed_at" timestamp with time zone,
    "rating" integer,
    "feedback" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "assignments_duration_estimate_minutes_check" CHECK ((("duration_estimate_minutes" IS NULL) OR (("duration_estimate_minutes" >= 1) AND ("duration_estimate_minutes" <= 240)))),
    CONSTRAINT "assignments_point_reward_check" CHECK ((("point_reward" >= 0) AND ("point_reward" <= 1000))),
    CONSTRAINT "assignments_rating_check" CHECK ((("rating" IS NULL) OR (("rating" >= 1) AND ("rating" <= 5)))),
    CONSTRAINT "assignments_reviewed_has_fields" CHECK ((("status" <> 'reviewed'::"text") OR (("submitted_at" IS NOT NULL) AND ("reviewed_at" IS NOT NULL) AND ("rating" IS NOT NULL)))),
    CONSTRAINT "assignments_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'submitted'::"text", 'reviewed'::"text"]))),
    CONSTRAINT "assignments_submitted_has_timestamp" CHECK ((("status" <> 'submitted'::"text") OR ("submitted_at" IS NOT NULL))),
    CONSTRAINT "assignments_title_check" CHECK ((("char_length"("title") >= 1) AND ("char_length"("title") <= 120)))
);


ALTER TABLE "public"."assignments" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."review_assignment"("p_assignment_id" "uuid", "p_rating" integer, "p_feedback" "text") RETURNS "public"."assignments"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_user_id        uuid := auth.uid();
  v_jwt_tenant_id  uuid;
  v_app_role       text;
  v_assignment     public.assignments%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'review_assignment: not authenticated' USING ERRCODE = '28000';
  END IF;

  v_jwt_tenant_id := NULLIF(auth.jwt() ->> 'tenant_id', '')::uuid;
  v_app_role      := auth.jwt() ->> 'app_role';

  IF v_jwt_tenant_id IS NULL THEN
    RAISE EXCEPTION 'review_assignment: missing tenant_id claim' USING ERRCODE = '28000';
  END IF;
  IF v_app_role IS DISTINCT FROM 'coach' THEN
    RAISE EXCEPTION 'review_assignment: caller is not a coach' USING ERRCODE = '42501';
  END IF;

  IF p_rating IS NULL OR p_rating < 1 OR p_rating > 5 THEN
    RAISE EXCEPTION 'review_assignment: rating must be 1-5' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_assignment
    FROM public.assignments
   WHERE id = p_assignment_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'review_assignment: assignment % not found', p_assignment_id USING ERRCODE = 'P0002';
  END IF;

  IF v_assignment.tenant_id <> v_jwt_tenant_id THEN
    RAISE EXCEPTION 'review_assignment: tenant mismatch' USING ERRCODE = '42501';
  END IF;

  -- Owning coach only (per v0.6 task requirement). The assignments table
  -- stores the assigning coach's auth.users id as coach_user_id, so we
  -- compare directly against auth.uid().
  IF v_assignment.coach_user_id IS DISTINCT FROM v_user_id THEN
    RAISE EXCEPTION 'review_assignment: only the assigning coach can review this drill' USING ERRCODE = '42501';
  END IF;

  IF v_assignment.status <> 'submitted' THEN
    RAISE EXCEPTION 'review_assignment: assignment is %, must be submitted', v_assignment.status USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.assignments
     SET status      = 'reviewed',
         reviewed_at = now(),
         rating      = p_rating,
         feedback    = NULLIF(btrim(p_feedback), '')
   WHERE id = v_assignment.id
   RETURNING * INTO v_assignment;

  RETURN v_assignment;
END;
$$;


ALTER FUNCTION "public"."review_assignment"("p_assignment_id" "uuid", "p_rating" integer, "p_feedback" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."rls_auto_enable"() RETURNS "event_trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'pg_catalog'
    AS $$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$$;


ALTER FUNCTION "public"."rls_auto_enable"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."save_camp_draft"("p_event_id" "uuid", "p_location_id" "uuid", "p_name" "text", "p_category" "text", "p_session_type_id" "uuid", "p_capacity" integer, "p_days" "jsonb", "p_request_id" "uuid", "p_expected_version" integer DEFAULT NULL::integer) RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_tenant uuid := (auth.jwt()->>'tenant_id')::uuid;
  v_payload jsonb := jsonb_build_array(p_event_id,p_location_id,p_name,p_category,p_session_type_id,p_capacity,p_days,p_expected_version);
  v_receipt public.camp_draft_receipts%ROWTYPE;
  v_event public.camp_events%ROWTYPE;
  v_id uuid;
  v_day jsonb;
  v_start timestamptz;
  v_end timestamptz;
  v_previous_end timestamptz;
  v_number integer := 0;
BEGIN
  IF COALESCE(auth.jwt()->>'app_role','') NOT IN ('owner','admin','super_admin')
    OR NOT COALESCE(public.can_manage_booking_location(v_tenant,p_location_id),false) THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'request_id_required'; END IF;
  IF NULLIF(trim(p_name),'') IS NULL OR length(p_name)>120 OR p_category IS NULL OR p_category NOT IN ('camp','clinic')
    OR p_capacity IS NULL OR p_capacity<=0 OR p_days IS NULL OR jsonb_typeof(p_days)<>'array'
    THEN RAISE EXCEPTION 'camp_name_category_capacity_and_days_required'; END IF;
  IF jsonb_array_length(p_days)<1 OR jsonb_array_length(p_days)>60 THEN RAISE EXCEPTION 'choose_1_to_60_event_days'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||v_tenant::text,0));
  SELECT * INTO v_receipt FROM public.camp_draft_receipts WHERE tenant_id=v_tenant AND actor_id=auth.uid() AND request_id=p_request_id;
  IF FOUND THEN
    IF v_receipt.payload IS DISTINCT FROM v_payload THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
    RETURN v_receipt.event_id;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.session_types WHERE id=p_session_type_id AND tenant_id=v_tenant AND is_active AND type_category='group')
    THEN RAISE EXCEPTION 'active_group_event_type_required'; END IF;
  IF p_event_id IS NULL THEN
    INSERT INTO public.camp_events(tenant_id,location_id,session_type_id,name,offering_category,capacity,created_by,updated_by)
      VALUES(v_tenant,p_location_id,p_session_type_id,trim(p_name),p_category,p_capacity,auth.uid(),auth.uid()) RETURNING id INTO v_id;
  ELSE
    SELECT * INTO v_event FROM public.camp_events WHERE id=p_event_id AND tenant_id=v_tenant AND location_id=p_location_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
    IF v_event.status<>'draft' OR v_event.sales_enabled OR EXISTS (SELECT 1 FROM public.camp_enrollments WHERE event_id=p_event_id)
      OR EXISTS (SELECT 1 FROM public.camp_purchase_confirmations WHERE event_id=p_event_id AND status='confirmed')
      THEN RAISE EXCEPTION 'camp_schedule_locked'; END IF;
    IF p_expected_version IS DISTINCT FROM v_event.version THEN RAISE EXCEPTION 'camp_draft_changed_refresh_required'; END IF;
    UPDATE public.camp_events SET name=trim(p_name),offering_category=p_category,session_type_id=p_session_type_id,
      capacity=p_capacity,updated_by=auth.uid(),updated_at=now(),version=version+1 WHERE id=p_event_id;
    DELETE FROM public.camp_event_days WHERE event_id=p_event_id;
    v_id := p_event_id;
  END IF;
  FOR v_day IN SELECT value FROM jsonb_array_elements(p_days) LOOP
    v_start := (v_day->>'starts_at')::timestamptz; v_end := (v_day->>'ends_at')::timestamptz;
    IF v_start IS NULL OR v_end IS NULL OR NOT isfinite(v_start) OR NOT isfinite(v_end)
      OR v_start<=now() OR v_end<=v_start OR (v_previous_end IS NOT NULL AND v_start<v_previous_end)
      THEN RAISE EXCEPTION 'event_days_must_be_future_ordered_and_nonoverlapping'; END IF;
    IF NULLIF(v_day->>'cage_number','') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.scheduling_resources WHERE tenant_id=v_tenant AND location_id=p_location_id
        AND cage_number=v_day->>'cage_number' AND is_active AND purpose IN ('instruction','both')
    ) THEN RAISE EXCEPTION 'camp_instruction_resource_required'; END IF;
    v_number := v_number+1;
    INSERT INTO public.camp_event_days(event_id,tenant_id,location_id,day_number,starts_at,ends_at,cage_number)
      VALUES(v_id,v_tenant,p_location_id,v_number,v_start,v_end,NULLIF(v_day->>'cage_number',''));
    v_previous_end := v_end;
  END LOOP;
  INSERT INTO public.camp_draft_receipts VALUES(v_tenant,auth.uid(),p_request_id,v_id,v_payload);
  RETURN v_id;
END;
$$;


ALTER FUNCTION "public"."save_camp_draft"("p_event_id" "uuid", "p_location_id" "uuid", "p_name" "text", "p_category" "text", "p_session_type_id" "uuid", "p_capacity" integer, "p_days" "jsonb", "p_request_id" "uuid", "p_expected_version" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."save_coaching_record"("p_request" "uuid", "p_kind" "text", "p_subject" "uuid", "p_data" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  b public.bookings%ROWTYPE; v_tenant uuid; v_result jsonb; receipt public.coaching_write_receipts%ROWTYPE;
  old_measurement public.coaching_measurements%ROWTYPE; v_date date;
BEGIN
  IF auth.uid() IS NULL OR p_request IS NULL OR p_subject IS NULL OR
    p_kind IS NULL OR p_kind NOT IN ('measurement','note','game') OR
    p_data IS NULL OR jsonb_typeof(p_data)<>'object' THEN RAISE EXCEPTION 'invalid_coaching_request'; END IF;
  IF p_kind='game' THEN
    IF NOT COALESCE(public.owns_coaching_athlete(p_subject),false) THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
    SELECT f.tenant_id INTO v_tenant FROM public.kids k JOIN public.families f ON f.id=k.family_id WHERE k.id=p_subject;
    v_date=(p_data->>'game_date')::date;
  ELSE
    IF NOT COALESCE(public.can_access_coaching_booking(p_subject),false) THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
    SELECT * INTO b FROM public.bookings WHERE id=p_subject FOR SHARE;
    v_tenant=b.tenant_id;
    v_date=(p_data->>'recorded_on')::date;
  END IF;
  IF v_date IS NULL OR v_date>current_date THEN RAISE EXCEPTION 'valid_past_or_current_date_required'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('coaching:'||auth.uid()::text||':'||p_request::text,0));
  SELECT * INTO receipt FROM public.coaching_write_receipts WHERE actor_id=auth.uid() AND request_id=p_request;
  IF FOUND THEN
    IF receipt.kind<>p_kind OR receipt.subject<>p_subject OR receipt.payload<>p_data THEN RAISE EXCEPTION 'request_id_payload_conflict'; END IF;
    RETURN receipt.result;
  END IF;
  IF p_kind='measurement' THEN
    IF p_data->>'replaces_id' IS NOT NULL THEN
      SELECT * INTO old_measurement FROM public.coaching_measurements WHERE id=(p_data->>'replaces_id')::uuid FOR UPDATE;
      IF NOT FOUND OR old_measurement.booking_id<>b.id THEN RAISE EXCEPTION 'invalid_correction_target'; END IF;
    END IF;
    INSERT INTO public.coaching_measurements(tenant_id,kid_id,location_id,booking_id,recorded_by,recorded_on,
      average_ev,peak_ev,unit,replaces_id,correction_reason)
    VALUES(v_tenant,b.kid_id,b.location_id,b.id,auth.uid(),v_date,(p_data->>'average_ev')::numeric,
      (p_data->>'peak_ev')::numeric,p_data->>'unit',(p_data->>'replaces_id')::uuid,p_data->>'correction_reason')
    RETURNING to_jsonb(coaching_measurements.*) INTO v_result;
  ELSIF p_kind='note' THEN
    INSERT INTO public.private_lesson_notes(tenant_id,kid_id,location_id,booking_id,recorded_by,recorded_on,lesson_number,body)
    VALUES(v_tenant,b.kid_id,b.location_id,b.id,auth.uid(),v_date,(p_data->>'lesson_number')::integer,trim(p_data->>'body'))
    RETURNING to_jsonb(private_lesson_notes.*) INTO v_result;
  ELSE
    INSERT INTO public.self_reported_games(tenant_id,kid_id,recorded_by,game_date,at_bats,singles,doubles,triples,
      home_runs,strikeouts,walks,rbis,notes)
    VALUES(v_tenant,p_subject,auth.uid(),v_date,(p_data->>'at_bats')::integer,(p_data->>'singles')::integer,
      (p_data->>'doubles')::integer,(p_data->>'triples')::integer,(p_data->>'home_runs')::integer,
      (p_data->>'strikeouts')::integer,(p_data->>'walks')::integer,(p_data->>'rbis')::integer,COALESCE(p_data->>'notes',''))
    RETURNING to_jsonb(self_reported_games.*) INTO v_result;
  END IF;
  INSERT INTO public.coaching_write_receipts VALUES(auth.uid(),p_request,p_kind,p_subject,p_data,v_result);
  INSERT INTO public.coaching_audit(tenant_id,actor_id,action,record_id)
    VALUES(v_tenant,auth.uid(),p_kind||'_created',(v_result->>'id')::uuid);
  RETURN v_result;
END;
$$;


ALTER FUNCTION "public"."save_coaching_record"("p_request" "uuid", "p_kind" "text", "p_subject" "uuid", "p_data" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_booking_capacity_override"("p_location_id" "uuid", "p_category" "text", "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_capacity" integer, "p_reason" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_tenant uuid := (auth.jwt()->>'tenant_id')::uuid;
  v_old public.scheduling_capacity_overrides%ROWTYPE;
  v_id uuid;
BEGIN
  IF NOT COALESCE(public.can_override_booking_capacity(v_tenant,p_location_id),false) THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  IF p_category IS NULL OR p_category NOT IN ('lesson','rental') OR p_start IS NULL OR p_end IS NULL
    OR NOT isfinite(p_start) OR NOT isfinite(p_end) OR p_end<=p_start OR p_end<=now()
    OR p_capacity IS NULL OR p_capacity<=0 OR NULLIF(trim(p_reason),'') IS NULL OR length(p_reason)>2000
    THEN RAISE EXCEPTION 'valid_window_capacity_and_reason_required'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||v_tenant::text,0));
  IF NOT EXISTS (SELECT 1 FROM public.scheduling_location_rules WHERE tenant_id=v_tenant AND location_id=p_location_id
    AND approved_at IS NOT NULL AND capacity_source='manual'
    AND CASE WHEN p_category='rental' THEN rental_capacity ELSE lesson_capacity END IS NOT NULL)
    THEN RAISE EXCEPTION 'capacity_policy_required'; END IF;
  SELECT * INTO v_old FROM public.scheduling_capacity_overrides
    WHERE tenant_id=v_tenant AND location_id=p_location_id AND category=p_category
      AND starts_at=p_start AND ends_at=p_end FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.scheduling_capacity_overrides WHERE tenant_id=v_tenant AND location_id=p_location_id
    AND category=p_category AND is_active AND starts_at<p_end AND ends_at>p_start AND id IS DISTINCT FROM v_old.id)
    THEN RAISE EXCEPTION 'overlapping_capacity_override'; END IF;
  IF v_old.is_active AND v_old.capacity=p_capacity AND v_old.reason=trim(p_reason) THEN RETURN v_old.id; END IF;
  INSERT INTO public.scheduling_capacity_overrides
    (tenant_id,location_id,category,starts_at,ends_at,capacity,reason,updated_by)
    VALUES(v_tenant,p_location_id,p_category,p_start,p_end,p_capacity,trim(p_reason),auth.uid())
    ON CONFLICT (location_id,category,starts_at,ends_at) DO UPDATE SET capacity=EXCLUDED.capacity,
      reason=EXCLUDED.reason,is_active=true,updated_by=EXCLUDED.updated_by,updated_at=now()
    RETURNING id INTO v_id;
  IF NOT public.booking_capacity_has_room(v_tenant,p_location_id,p_category='rental',greatest(p_start,now()),p_end,NULL,0)
    THEN RAISE EXCEPTION 'capacity_below_existing_reservations'; END IF;
  INSERT INTO public.scheduling_override_history
    (override_id,tenant_id,location_id,category,starts_at,ends_at,previous_capacity,new_capacity,actor_id,reason)
    VALUES(v_id,v_tenant,p_location_id,p_category,p_start,p_end,
      CASE WHEN v_old.is_active THEN v_old.capacity ELSE NULL END,p_capacity,auth.uid(),trim(p_reason));
  RETURN v_id;
END;
$$;


ALTER FUNCTION "public"."set_booking_capacity_override"("p_location_id" "uuid", "p_category" "text", "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_capacity" integer, "p_reason" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_manual_location_capacity"("p_location_id" "uuid", "p_lesson_capacity" integer, "p_rental_capacity" integer) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_tenant uuid := (auth.jwt()->>'tenant_id')::uuid;
  v_previous public.scheduling_location_rules%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR COALESCE(auth.jwt()->>'app_role','') NOT IN ('owner','super_admin')
    OR NOT COALESCE(public.can_manage_booking_location(v_tenant,p_location_id),false) THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  IF p_lesson_capacity IS NULL OR p_rental_capacity IS NULL OR p_lesson_capacity<=0 OR p_rental_capacity<=0
    THEN RAISE EXCEPTION 'positive_capacity_required'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||v_tenant::text,0));
  SELECT * INTO v_previous FROM public.scheduling_location_rules WHERE location_id=p_location_id AND tenant_id=v_tenant FOR UPDATE;
  INSERT INTO public.scheduling_location_rules
    (tenant_id,location_id,lesson_capacity,rental_capacity,capacity_source,approved_by,approved_at)
    VALUES(v_tenant,p_location_id,p_lesson_capacity,p_rental_capacity,'manual',auth.uid(),now())
    ON CONFLICT (location_id) DO UPDATE SET lesson_capacity=EXCLUDED.lesson_capacity,rental_capacity=EXCLUDED.rental_capacity,
      capacity_source='manual',approved_by=EXCLUDED.approved_by,approved_at=EXCLUDED.approved_at;
  IF NOT public.booking_capacity_has_room(v_tenant,p_location_id,false,now(),'infinity'::timestamptz,NULL,0)
    OR NOT public.booking_capacity_has_room(v_tenant,p_location_id,true,now(),'infinity'::timestamptz,NULL,0)
    THEN RAISE EXCEPTION 'capacity_below_existing_reservations'; END IF;
  INSERT INTO public.scheduling_capacity_history
    (tenant_id,location_id,actor_id,previous_lesson_capacity,previous_rental_capacity,lesson_capacity,rental_capacity)
    VALUES(v_tenant,p_location_id,auth.uid(),v_previous.lesson_capacity,v_previous.rental_capacity,p_lesson_capacity,p_rental_capacity);
END;
$$;


ALTER FUNCTION "public"."set_manual_location_capacity"("p_location_id" "uuid", "p_lesson_capacity" integer, "p_rental_capacity" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_scheduling_resource"("p_location_id" "uuid", "p_cage_number" "text", "p_purpose" "text", "p_active" boolean, "p_reason" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $_$
DECLARE
  v_tenant uuid := (auth.jwt()->>'tenant_id')::uuid;
  v_old public.scheduling_resources%ROWTYPE;
  v_id uuid;
BEGIN
  IF COALESCE(auth.jwt()->>'app_role','') NOT IN ('owner','super_admin')
    OR NOT COALESCE(public.can_manage_booking_location(v_tenant,p_location_id),false) THEN RAISE EXCEPTION 'PERMISSION_DENIED'; END IF;
  IF p_cage_number IS NULL OR trim(p_cage_number)!~'^[A-Za-z0-9][A-Za-z0-9 -]{0,39}$'
    OR p_purpose IS NULL OR p_purpose NOT IN ('instruction','rental','both')
    OR p_active IS NULL OR NULLIF(trim(p_reason),'') IS NULL OR length(p_reason)>2000
    THEN RAISE EXCEPTION 'resource_name_purpose_and_reason_required'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||v_tenant::text,0));
  SELECT * INTO v_old FROM public.scheduling_resources WHERE tenant_id=v_tenant
    AND location_id=p_location_id AND cage_number=trim(p_cage_number) FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM public.bookings b JOIN public.session_types st ON st.id=b.session_type_id
    WHERE b.tenant_id=v_tenant AND b.location_id=p_location_id AND b.cage_number=trim(p_cage_number)
      AND b.status NOT IN ('cancelled','no_show') AND b.scheduled_end>now()
      AND (NOT p_active OR (p_purpose<>'both' AND p_purpose<>CASE WHEN st.type_category='cage' THEN 'rental' ELSE 'instruction' END))
  ) THEN RAISE EXCEPTION 'resource_has_future_reservations'; END IF;
  IF v_old.id IS NOT NULL AND v_old.purpose=p_purpose AND v_old.is_active=p_active THEN RETURN v_old.id; END IF;
  INSERT INTO public.scheduling_resources(tenant_id,location_id,cage_number,purpose,is_active)
    VALUES(v_tenant,p_location_id,trim(p_cage_number),p_purpose,p_active)
    ON CONFLICT (location_id,cage_number) DO UPDATE SET purpose=EXCLUDED.purpose,is_active=EXCLUDED.is_active
    RETURNING id INTO v_id;
  INSERT INTO public.scheduling_resource_history
    (resource_id,tenant_id,location_id,previous_purpose,purpose,previous_active,is_active,actor_id,reason)
    VALUES(v_id,v_tenant,p_location_id,v_old.purpose,p_purpose,v_old.is_active,p_active,auth.uid(),trim(p_reason));
  RETURN v_id;
END;
$_$;


ALTER FUNCTION "public"."set_scheduling_resource"("p_location_id" "uuid", "p_cage_number" "text", "p_purpose" "text", "p_active" boolean, "p_reason" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."set_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sign_waiver"("p_waiver_id" "uuid", "p_app_version" "text" DEFAULT NULL::"text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_family_id        uuid;
  v_tenant_id        uuid;
  v_waiver_tenant_id uuid;
BEGIN
  -- Resolve caller's family_id and tenant_id from JWT custom claims
  v_family_id := (auth.jwt() ->> 'family_id')::uuid;
  v_tenant_id := (auth.jwt() ->> 'tenant_id')::uuid;

  IF v_family_id IS NULL THEN
    RAISE EXCEPTION 'sign_waiver: caller is not a parent (no family_id in JWT)';
  END IF;

  -- Verify the waiver belongs to the caller's tenant (prevent cross-tenant signing)
  SELECT tenant_id
    INTO v_waiver_tenant_id
    FROM public.waivers
   WHERE id = p_waiver_id;

  IF v_waiver_tenant_id IS NULL THEN
    RAISE EXCEPTION 'sign_waiver: waiver not found';
  END IF;

  IF v_waiver_tenant_id <> v_tenant_id THEN
    RAISE EXCEPTION 'sign_waiver: cross-tenant waiver signing is not allowed';
  END IF;

  -- Idempotent insert — subsequent calls for the same (family, waiver) pair are no-ops
  INSERT INTO public.family_waivers (family_id, waiver_id, app_version)
  VALUES (v_family_id, p_waiver_id, p_app_version)
  ON CONFLICT (family_id, waiver_id) DO NOTHING;
END;
$$;


ALTER FUNCTION "public"."sign_waiver"("p_waiver_id" "uuid", "p_app_version" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."tg_training_videos_set_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."tg_training_videos_set_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."toggle_swing_favorite"("p_swing_id" "uuid") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user_id    uuid := auth.uid();
  v_tenant_id  uuid := NULLIF(auth.jwt() ->> 'tenant_id', '')::uuid;
  v_kid_id     uuid;
  v_swing_tid  uuid;
  v_existing   uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'toggle_swing_favorite: not authenticated' USING ERRCODE = '28000';
  END IF;
  IF v_tenant_id IS NULL THEN
    RAISE EXCEPTION 'toggle_swing_favorite: missing tenant_id claim' USING ERRCODE = '28000';
  END IF;

  -- Verify the swing belongs to the caller's family + tenant. We resolve
  -- the kid_id from the swing so we don't trust the caller for it.
  SELECT s.kid_id, s.tenant_id INTO v_kid_id, v_swing_tid
  FROM public.swings s
  JOIN public.kids k    ON k.id = s.kid_id
  JOIN public.families f ON f.id = k.family_id
  WHERE s.id = p_swing_id
    AND s.tenant_id = v_tenant_id
    AND f.parent_user_id = v_user_id
    AND f.tenant_id = v_tenant_id;

  IF v_kid_id IS NULL THEN
    RAISE EXCEPTION 'toggle_swing_favorite: swing not found or not visible'
      USING ERRCODE = '42501';
  END IF;

  SELECT id INTO v_existing
  FROM public.kid_swing_favorites
  WHERE parent_user_id = v_user_id AND swing_id = p_swing_id;

  IF v_existing IS NOT NULL THEN
    DELETE FROM public.kid_swing_favorites WHERE id = v_existing;
    RETURN false;
  END IF;

  INSERT INTO public.kid_swing_favorites (tenant_id, kid_id, swing_id, parent_user_id)
  VALUES (v_swing_tid, v_kid_id, p_swing_id, v_user_id)
  ON CONFLICT (parent_user_id, swing_id) DO NOTHING;

  RETURN true;
END;
$$;


ALTER FUNCTION "public"."toggle_swing_favorite"("p_swing_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."training_apply_rules"("p_tenant" "uuid", "p_user" "uuid" DEFAULT NULL::"uuid") RETURNS integer
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare rule training_rules; usr record; c training_courses; cid uuid; cids uuid[];
  cycle_no integer; aid uuid; prereqs uuid[]; inserted integer:=0; due timestamptz;
begin
  -- Transaction-scoped lock makes concurrent portal opens idempotent.
  perform pg_advisory_xact_lock(hashtextextended('training-rules:'||p_tenant::text,0));
  for rule in select * from training_rules where tenant_id=p_tenant and enabled and starts_at<=now() order by id loop
    if rule.path_id is not null then
      select course_ids into cids from training_paths where id=rule.path_id and tenant_id=p_tenant;
    else cids:=array[rule.course_id]; end if;
    if cids is null or exists(select 1 from unnest(cids) x left join training_courses tc on tc.id=x
      where tc.id is null or tc.tenant_id<>p_tenant or tc.archived or tc.published_version is null) then continue; end if;
    for usr in select u.id from auth.users u join tenants t on t.id=p_tenant
      where (p_user is null or u.id=p_user)
      and (u.raw_user_meta_data->>'tenant_slug'=t.slug or u.raw_user_meta_data->>'tenant_id'=t.id::text)
      and (u.raw_user_meta_data->>'app_role'=rule.audience or
        rule.audience='staff' and u.raw_user_meta_data->>'app_role'='coach' and exists(
          select 1 from coaches co where co.user_id=u.id and co.tenant_id=t.id and co.capabilities->>'preset'='staff'))
      and (u.banned_until is null or u.banned_until<now())
    loop
      prereqs:='{}';
      foreach cid in array cids loop
        select * into c from training_courses where id=cid;
        -- Do not create a new cycle while an earlier enrollment remains unfinished.
        select id into aid from training_assignments where tenant_id=p_tenant and course_id=cid and user_id=usr.id and completed_at is null order by created_at desc limit 1;
        if aid is not null then prereqs:=array_append(prereqs,aid); continue; end if;
        if exists(select 1 from training_assignments where tenant_id=p_tenant and course_id=cid and user_id=usr.id and version=c.published_version and
          (rule.repeat_days is null or completed_at > now()-make_interval(days=>rule.repeat_days))) then
          select id into aid from training_assignments where tenant_id=p_tenant and course_id=cid and user_id=usr.id order by created_at desc limit 1;
          prereqs:=array_append(prereqs,aid); continue;
        end if;
        select coalesce(max(cycle),-1)+1 into cycle_no from training_assignments where course_id=cid and user_id=usr.id and version=c.published_version;
        due:=now()+make_interval(days=>rule.due_days);
        insert into training_assignments(tenant_id,course_id,version,user_id,assigned_by,due_at,path_id,prerequisite_ids,cycle,source)
        values(p_tenant,cid,c.published_version,usr.id,c.created_by,due,rule.path_id,prereqs,cycle_no,'rule:'||rule.id::text)
        on conflict(course_id,version,user_id,cycle) do nothing
        returning id into aid;
        if aid is not null then inserted:=inserted+1;
        else select id into aid from training_assignments where course_id=cid and version=c.published_version and user_id=usr.id and cycle=cycle_no; end if;
        prereqs:=array_append(prereqs,aid);
      end loop;
    end loop;
  end loop;
  return inserted;
end $$;


ALTER FUNCTION "public"."training_apply_rules"("p_tenant" "uuid", "p_user" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."training_mutate"("p_tenant" "uuid", "p_actor" "uuid", "p_action" "text", "p_id" "uuid", "p_data" "jsonb" DEFAULT '{}'::"jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
  c training_courses; a training_assignments; b training_import_batches;
  v integer; n integer := 0; r jsonb; item jsonb; cid uuid; uid uuid; aid uuid;
  course_ids uuid[]; prereqs uuid[]; path uuid; ids uuid[];
begin
  if p_action in ('save','publish','archive','restore','editors') then
    select * into c from training_courses where id=p_id and tenant_id=p_tenant for update;
    if c.id is null then raise exception 'Course not found'; end if;
    if p_action='save' then
      if c.updated_at <> (p_data->>'updated_at')::timestamptz then raise exception 'This draft changed. Reload before saving.'; end if;
      update training_courses set draft=p_data->'draft',updated_at=clock_timestamp() where id=c.id;
    elsif p_action='publish' then
      if c.archived then raise exception 'Restore the course before publishing'; end if;
      if c.updated_at <> (p_data->>'updated_at')::timestamptz then raise exception 'This draft changed. Reload before publishing.'; end if;
      v:=coalesce(c.published_version,0)+1;
      insert into training_revisions(course_id,version,content,published_by) values(c.id,v,c.draft,p_actor);
      update training_courses set published_version=v,updated_at=clock_timestamp() where id=c.id;
    elsif p_action='editors' then
      update training_courses set editors=array(select jsonb_array_elements_text(p_data->'editors')::uuid),updated_at=clock_timestamp() where id=c.id;
    else
      update training_courses set archived=(p_action='archive'),updated_at=clock_timestamp() where id=c.id;
    end if;
  elsif p_action='assign' then
    path:=(p_data->>'pathId')::uuid;
    if path is not null then
      select tp.course_ids into course_ids from training_paths tp where tp.id=path and tp.tenant_id=p_tenant for share;
      if course_ids is null then raise exception 'Path not found'; end if;
    else course_ids:=array[(p_data->>'courseId')::uuid]; end if;
    foreach uid in array array(select jsonb_array_elements_text(p_data->'userIds')::uuid) loop
      prereqs:='{}';
      foreach cid in array course_ids loop
        select * into c from training_courses where id=cid and tenant_id=p_tenant for share;
        if c.id is null or c.archived or c.published_version is null then raise exception 'All assigned courses must be published and active'; end if;
        insert into training_assignments(tenant_id,course_id,version,user_id,assigned_by,due_at,path_id,prerequisite_ids)
        values(p_tenant,c.id,c.published_version,uid,p_actor,(p_data->>'dueAt')::timestamptz,path,prereqs)
        on conflict(course_id,version,user_id,cycle) do nothing returning id into aid;
        if aid is not null then n:=n+1;
        else select id into aid from training_assignments where course_id=c.id and version=c.published_version and user_id=uid and cycle=0; end if;
        prereqs:=array_append(prereqs,aid);
      end loop;
    end loop;
  elsif p_action in ('progress','attempt','complete','signoff') then
    select * into a from training_assignments where id=p_id and tenant_id=p_tenant for update;
    if a.id is null then raise exception 'Assignment not found'; end if;
    if p_action<>'signoff' and a.user_id<>p_actor then raise exception 'Not your assignment'; end if;
    if exists(select 1 from training_assignments where id=any(a.prerequisite_ids) and completed_at is null) then
      raise exception 'Complete earlier courses in this path first';
    end if;
    select content into r from training_revisions where course_id=a.course_id and version=a.version;
    if p_action in ('progress','signoff') then
      select x into item from jsonb_array_elements(r->'lessons') x where x->>'id'=p_data->>'lessonId';
      if item is null then raise exception 'Lesson not found'; end if;
      if p_action='signoff' and a.user_id=p_actor then raise exception 'A different manager must verify this practical lesson'; end if;
      if p_action='signoff' and coalesce((item->>'managerSignoff')::boolean,false)=false then raise exception 'Lesson does not require sign-off'; end if;
      if p_action='progress' and coalesce((item->>'managerSignoff')::boolean,false) then raise exception 'A manager must sign off this lesson'; end if;
      insert into training_progress(assignment_id,lesson_id,signed_off_by)
      values(a.id,p_data->>'lessonId',case when p_action='signoff' then p_actor else null end)
      on conflict do nothing;
    elsif p_action='attempt' then
      if exists(select 1 from jsonb_array_elements(r->'lessons') x where not exists(
        select 1 from training_progress where assignment_id=a.id and lesson_id=x->>'id')) then raise exception 'Complete all lessons before taking the quiz'; end if;
      if a.completed_at is not null then raise exception 'Training already completed'; end if;
      if (select count(*) from training_attempts where assignment_id=a.id) >= (r->>'maxAttempts')::integer then raise exception 'Attempt limit reached'; end if;
      if jsonb_array_length(r->'questions')=0 then raise exception 'This course has no quiz'; end if;
      insert into training_attempts(assignment_id,score,passed,answers)
      values(a.id,(p_data->>'score')::integer,(p_data->>'passed')::boolean,p_data->'answers');
    else
      if exists(select 1 from jsonb_array_elements(r->'lessons') x where not exists(
        select 1 from training_progress where assignment_id=a.id and lesson_id=x->>'id')) then raise exception 'Complete all lessons first'; end if;
      if jsonb_array_length(r->'questions')>0 and not exists(select 1 from training_attempts where assignment_id=a.id and passed) then raise exception 'Pass the quiz first'; end if;
      if length(coalesce(r->>'acknowledgment',''))>0 and length(trim(coalesce(p_data->>'acknowledgedName','')))<2 then raise exception 'Enter your name to acknowledge this policy'; end if;
      update training_assignments set completed_at=coalesce(completed_at,now()),
        acknowledged_at=case when length(coalesce(r->>'acknowledgment',''))>0 then coalesce(acknowledged_at,now()) else null end,
        acknowledged_name=case when length(coalesce(r->>'acknowledgment',''))>0 then coalesce(acknowledged_name,p_data->>'acknowledgedName') else null end
        where id=a.id;
    end if;
  elsif p_action in ('import','rollback') then
    select * into b from training_import_batches where id=p_id and tenant_id=p_tenant for update;
    if b.id is null then raise exception 'Import batch not found'; end if;
    if p_action='import' then
      if b.status='imported' then return jsonb_build_object('count',0); end if;
      if b.status<>'staged' then raise exception 'Rolled-back batches cannot be imported again'; end if;
      if exists(select 1 from jsonb_array_elements(b.manifest->'items') x where x->>'status'='blocked') then raise exception 'Resolve blocked items in a new manifest before importing'; end if;
      for item in select * from jsonb_array_elements(b.manifest->'items') loop
        if item->>'status'='ready' then
          insert into training_courses(tenant_id,draft,created_by,import_batch_id,source_id)
          values(p_tenant,item->'course',p_actor,b.id,b.source||':'||(item->>'sourceId'));
          n:=n+1;
        end if;
      end loop;
      for item in select * from jsonb_array_elements(coalesce(b.manifest->'historicalRecords','[]')) loop
        insert into training_history(tenant_id,batch_id,source_id,record)
        values(p_tenant,b.id,b.source||':'||(item->>'sourceId'),item);
      end loop;
      update training_import_batches set status='imported',imported_at=now() where id=b.id;
    else
      if b.status<>'imported' then raise exception 'Only imported batches can be rolled back'; end if;
      select array_agg(id) into ids from training_courses where import_batch_id=b.id;
      perform 1 from training_courses where import_batch_id=b.id for update;
      if exists(select 1 from training_courses where import_batch_id=b.id and (published_version is not null or updated_at > b.imported_at))
        or exists(select 1 from training_paths tp where tp.tenant_id=p_tenant and tp.course_ids && ids) then
        raise exception 'Batch contains published, edited or path-linked courses. Rollback is blocked to preserve work.';
      end if;
      delete from training_courses where import_batch_id=b.id;
      delete from training_history where batch_id=b.id;
      update training_import_batches set status='rolled_back',rolled_back_at=now() where id=b.id;
    end if;
  else raise exception 'Unknown action';
  end if;
  insert into training_audit(tenant_id,actor_id,action,entity_id) values(p_tenant,p_actor,p_action,p_id);
  return jsonb_build_object('id',p_id,'ok',true,'count',n);
end $$;


ALTER FUNCTION "public"."training_mutate"("p_tenant" "uuid", "p_actor" "uuid", "p_action" "text", "p_id" "uuid", "p_data" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."trg_promote_waitlist_on_cancel"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_supabase_url       text;
  v_service_role_key   text;
  v_slot_key           text;
BEGIN
  -- Only fire on cancellation transitions
  IF NEW.status NOT IN ('cancelled', 'no_show') THEN
    RETURN NEW;
  END IF;
  IF OLD.status IN ('cancelled', 'no_show') THEN
    RETURN NEW; -- already cancelled, no re-fire
  END IF;

  v_supabase_url     := current_setting('app.settings.supabase_url', true);
  v_service_role_key := current_setting('app.settings.service_role_key', true);

  IF v_supabase_url IS NULL OR v_supabase_url = '' THEN
    RETURN NEW; -- pg_net not configured; skip silently
  END IF;

  v_slot_key := NEW.coach_id::text || '_' || to_char(NEW.scheduled_start AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');

  PERFORM net.http_post(
    url     := v_supabase_url || '/functions/v1/promote-waitlist',
    headers := jsonb_build_object(
      'Content-Type',  'application/json',
      'Authorization', 'Bearer ' || v_service_role_key
    ),
    body    := jsonb_build_object(
      'session_slot_key', v_slot_key,
      'tenant_id',        NEW.tenant_id::text
    )
  );

  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."trg_promote_waitlist_on_cancel"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."undo_check_in"("p_booking_id" "uuid") RETURNS json
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT public.record_booking_attendance(p_booking_id,'undo');
$$;


ALTER FUNCTION "public"."undo_check_in"("p_booking_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_assignment_for_coach"("p_assignment_id" "uuid", "p_title" "text", "p_description" "text", "p_due_date" "date", "p_drill_video_id" "uuid") RETURNS "public"."assignments"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_user_id        uuid := auth.uid();
  v_jwt_tenant_id  uuid;
  v_app_role       text;
  v_assignment     public.assignments%ROWTYPE;
  v_clean_title    text;
  v_clean_desc     text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'update_assignment_for_coach: not authenticated' USING ERRCODE = '28000';
  END IF;

  v_jwt_tenant_id := NULLIF(auth.jwt() ->> 'tenant_id', '')::uuid;
  v_app_role      := auth.jwt() ->> 'app_role';

  IF v_jwt_tenant_id IS NULL THEN
    RAISE EXCEPTION 'update_assignment_for_coach: missing tenant_id claim' USING ERRCODE = '28000';
  END IF;
  IF v_app_role IS DISTINCT FROM 'coach' THEN
    RAISE EXCEPTION 'update_assignment_for_coach: caller is not a coach' USING ERRCODE = '42501';
  END IF;

  v_clean_title := btrim(coalesce(p_title, ''));
  IF char_length(v_clean_title) < 1 OR char_length(v_clean_title) > 120 THEN
    RAISE EXCEPTION 'update_assignment_for_coach: title must be 1-120 chars' USING ERRCODE = '22023';
  END IF;

  v_clean_desc := NULLIF(btrim(coalesce(p_description, '')), '');

  -- Lock the row so a concurrent complete_assignment_for_kid cannot flip
  -- status under us mid-edit.
  SELECT * INTO v_assignment
    FROM public.assignments
   WHERE id = p_assignment_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'update_assignment_for_coach: assignment % not found', p_assignment_id USING ERRCODE = 'P0002';
  END IF;

  IF v_assignment.tenant_id <> v_jwt_tenant_id THEN
    RAISE EXCEPTION 'update_assignment_for_coach: tenant mismatch' USING ERRCODE = '42501';
  END IF;

  IF v_assignment.coach_user_id <> v_user_id THEN
    RAISE EXCEPTION 'update_assignment_for_coach: only the assigning coach can edit' USING ERRCODE = '42501';
  END IF;

  IF v_assignment.status <> 'pending' THEN
    RAISE EXCEPTION 'update_assignment_for_coach: assignment is %, edits are only allowed while pending', v_assignment.status USING ERRCODE = 'P0001';
  END IF;

  -- Defence-in-depth: drill video, if present, must be in tenant AND
  -- uploaded by the caller. Same check the create flow performs.
  IF p_drill_video_id IS NOT NULL THEN
    PERFORM 1
       FROM public.videos v
      WHERE v.id = p_drill_video_id
        AND v.tenant_id = v_jwt_tenant_id
        AND v.uploaded_by_user_id = v_user_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'update_assignment_for_coach: drill video does not belong to caller' USING ERRCODE = '42501';
    END IF;
  END IF;

  UPDATE public.assignments
     SET title          = v_clean_title,
         description    = v_clean_desc,
         due_date       = p_due_date,
         drill_video_id = p_drill_video_id
   WHERE id = v_assignment.id
   RETURNING * INTO v_assignment;

  RETURN v_assignment;
END;
$$;


ALTER FUNCTION "public"."update_assignment_for_coach"("p_assignment_id" "uuid", "p_title" "text", "p_description" "text", "p_due_date" "date", "p_drill_video_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."validate_booking_location"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_family_primary_location_id uuid;
  v_allow_cross               boolean;
BEGIN
  -- Resolve the family's primary location via kid.
  SELECT f.primary_location_id
    INTO v_family_primary_location_id
    FROM public.kids k
    JOIN public.families f ON f.id = k.family_id
   WHERE k.id = NEW.kid_id;

  -- Read the tenant flag (default false if config row is missing).
  SELECT allow_cross_location_booking
    INTO v_allow_cross
    FROM public.tenant_config
   WHERE tenant_id = NEW.tenant_id;

  v_allow_cross := COALESCE(v_allow_cross, false);

  -- If cross-location is not allowed and the booking is at a different
  -- location from the family's primary, reject it.
  IF NOT v_allow_cross
     AND v_family_primary_location_id IS NOT NULL
     AND NEW.location_id IS DISTINCT FROM v_family_primary_location_id
  THEN
    RAISE EXCEPTION 'cross_location_booking_not_allowed: booking location % differs from family primary location %',
      NEW.location_id, v_family_primary_location_id
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."validate_booking_location"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."validate_promo_code"("p_code" "text", "p_plan_name" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_tenant_id uuid;
  v_role      text;
  v_row       public.promo_codes%ROWTYPE;
BEGIN
  -- Verify caller is admin or owner for this tenant
  v_tenant_id := (auth.jwt() ->> 'tenant_id')::uuid;
  v_role      := (auth.jwt() ->> 'app_role');
  IF v_tenant_id IS NULL OR v_role NOT IN ('admin', 'owner') THEN
    RETURN jsonb_build_object('ok', false, 'error_code', 'FORBIDDEN');
  END IF;

  -- Look up the code (case-insensitive) for this tenant
  SELECT *
    INTO v_row
    FROM public.promo_codes
   WHERE tenant_id = v_tenant_id
     AND lower(code) = lower(p_code)
   LIMIT 1;

  IF NOT FOUND OR NOT v_row.is_active THEN
    RETURN jsonb_build_object('ok', false, 'error_code', 'INVALID');
  END IF;

  IF v_row.expires_at IS NOT NULL AND v_row.expires_at <= now() THEN
    RETURN jsonb_build_object('ok', false, 'error_code', 'EXPIRED');
  END IF;

  -- Soft cap check (not locked — use consume_promo_code for hard enforcement)
  IF v_row.max_redemptions IS NOT NULL AND v_row.redemptions_used >= v_row.max_redemptions THEN
    RETURN jsonb_build_object('ok', false, 'error_code', 'EXHAUSTED');
  END IF;

  -- Plan mismatch: only check when applicable_plan_names is non-empty AND p_plan_name provided
  IF p_plan_name IS NOT NULL
     AND array_length(v_row.applicable_plan_names, 1) > 0
     AND NOT (p_plan_name = ANY(v_row.applicable_plan_names)) THEN
    RETURN jsonb_build_object('ok', false, 'error_code', 'PLAN_MISMATCH');
  END IF;

  RETURN jsonb_build_object(
    'ok',                       true,
    'id',                       v_row.id,
    'code',                     v_row.code,
    'discount_type',            v_row.discount_type,
    'discount_value',           v_row.discount_value,
    'stripe_promotion_code_id', v_row.stripe_promotion_code_id
  );
END;
$$;


ALTER FUNCTION "public"."validate_promo_code"("p_code" "text", "p_plan_name" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."validate_promo_code"("p_code" "text", "p_plan_name" "text") IS 'Read-only promo code preview. Caller must be admin/owner. Does NOT increment redemptions_used.';



CREATE TABLE IF NOT EXISTS "auth"."audit_log_entries" (
    "instance_id" "uuid",
    "id" "uuid" NOT NULL,
    "payload" json,
    "created_at" timestamp with time zone,
    "ip_address" character varying(64) DEFAULT ''::character varying NOT NULL
);


ALTER TABLE "auth"."audit_log_entries" OWNER TO "supabase_auth_admin";


COMMENT ON TABLE "auth"."audit_log_entries" IS 'Auth: Audit trail for user actions.';



CREATE TABLE IF NOT EXISTS "auth"."custom_oauth_providers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "provider_type" "text" NOT NULL,
    "identifier" "text" NOT NULL,
    "name" "text" NOT NULL,
    "client_id" "text" NOT NULL,
    "client_secret" "text" NOT NULL,
    "acceptable_client_ids" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "scopes" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "pkce_enabled" boolean DEFAULT true NOT NULL,
    "attribute_mapping" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "authorization_params" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "email_optional" boolean DEFAULT false NOT NULL,
    "issuer" "text",
    "discovery_url" "text",
    "skip_nonce_check" boolean DEFAULT false NOT NULL,
    "cached_discovery" "jsonb",
    "discovery_cached_at" timestamp with time zone,
    "authorization_url" "text",
    "token_url" "text",
    "userinfo_url" "text",
    "jwks_uri" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "custom_claims_allowlist" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "client_auth_method" "text" DEFAULT 'client_secret'::"text" NOT NULL,
    "client_assertion_audience" "text",
    CONSTRAINT "custom_oauth_providers_authorization_url_https" CHECK ((("authorization_url" IS NULL) OR ("authorization_url" ~~ 'https://%'::"text"))),
    CONSTRAINT "custom_oauth_providers_authorization_url_length" CHECK ((("authorization_url" IS NULL) OR ("char_length"("authorization_url") <= 2048))),
    CONSTRAINT "custom_oauth_providers_client_id_length" CHECK ((("char_length"("client_id") >= 1) AND ("char_length"("client_id") <= 512))),
    CONSTRAINT "custom_oauth_providers_discovery_url_length" CHECK ((("discovery_url" IS NULL) OR ("char_length"("discovery_url") <= 2048))),
    CONSTRAINT "custom_oauth_providers_identifier_format" CHECK (("identifier" ~ '^[a-z0-9][a-z0-9:-]{0,48}[a-z0-9]$'::"text")),
    CONSTRAINT "custom_oauth_providers_issuer_length" CHECK ((("issuer" IS NULL) OR (("char_length"("issuer") >= 1) AND ("char_length"("issuer") <= 2048)))),
    CONSTRAINT "custom_oauth_providers_jwks_uri_https" CHECK ((("jwks_uri" IS NULL) OR ("jwks_uri" ~~ 'https://%'::"text"))),
    CONSTRAINT "custom_oauth_providers_jwks_uri_length" CHECK ((("jwks_uri" IS NULL) OR ("char_length"("jwks_uri") <= 2048))),
    CONSTRAINT "custom_oauth_providers_name_length" CHECK ((("char_length"("name") >= 1) AND ("char_length"("name") <= 100))),
    CONSTRAINT "custom_oauth_providers_oauth2_requires_endpoints" CHECK ((("provider_type" <> 'oauth2'::"text") OR (("authorization_url" IS NOT NULL) AND ("token_url" IS NOT NULL) AND ("userinfo_url" IS NOT NULL)))),
    CONSTRAINT "custom_oauth_providers_oidc_discovery_url_https" CHECK ((("provider_type" <> 'oidc'::"text") OR ("discovery_url" IS NULL) OR ("discovery_url" ~~ 'https://%'::"text"))),
    CONSTRAINT "custom_oauth_providers_oidc_issuer_https" CHECK ((("provider_type" <> 'oidc'::"text") OR ("issuer" IS NULL) OR ("issuer" ~~ 'https://%'::"text"))),
    CONSTRAINT "custom_oauth_providers_oidc_requires_issuer" CHECK ((("provider_type" <> 'oidc'::"text") OR ("issuer" IS NOT NULL))),
    CONSTRAINT "custom_oauth_providers_provider_type_check" CHECK (("provider_type" = ANY (ARRAY['oauth2'::"text", 'oidc'::"text"]))),
    CONSTRAINT "custom_oauth_providers_token_url_https" CHECK ((("token_url" IS NULL) OR ("token_url" ~~ 'https://%'::"text"))),
    CONSTRAINT "custom_oauth_providers_token_url_length" CHECK ((("token_url" IS NULL) OR ("char_length"("token_url") <= 2048))),
    CONSTRAINT "custom_oauth_providers_userinfo_url_https" CHECK ((("userinfo_url" IS NULL) OR ("userinfo_url" ~~ 'https://%'::"text"))),
    CONSTRAINT "custom_oauth_providers_userinfo_url_length" CHECK ((("userinfo_url" IS NULL) OR ("char_length"("userinfo_url") <= 2048)))
);


ALTER TABLE "auth"."custom_oauth_providers" OWNER TO "supabase_auth_admin";


CREATE TABLE IF NOT EXISTS "auth"."flow_state" (
    "id" "uuid" NOT NULL,
    "user_id" "uuid",
    "auth_code" "text",
    "code_challenge_method" "auth"."code_challenge_method",
    "code_challenge" "text",
    "provider_type" "text" NOT NULL,
    "provider_access_token" "text",
    "provider_refresh_token" "text",
    "created_at" timestamp with time zone,
    "updated_at" timestamp with time zone,
    "authentication_method" "text" NOT NULL,
    "auth_code_issued_at" timestamp with time zone,
    "invite_token" "text",
    "referrer" "text",
    "oauth_client_state_id" "uuid",
    "linking_target_id" "uuid",
    "email_optional" boolean DEFAULT false NOT NULL
);


ALTER TABLE "auth"."flow_state" OWNER TO "supabase_auth_admin";


COMMENT ON TABLE "auth"."flow_state" IS 'Stores metadata for all OAuth/SSO login flows';



CREATE TABLE IF NOT EXISTS "auth"."identities" (
    "provider_id" "text" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "identity_data" "jsonb" NOT NULL,
    "provider" "text" NOT NULL,
    "last_sign_in_at" timestamp with time zone,
    "created_at" timestamp with time zone,
    "updated_at" timestamp with time zone,
    "email" "text" GENERATED ALWAYS AS ("lower"(("identity_data" ->> 'email'::"text"))) STORED,
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL
);


ALTER TABLE "auth"."identities" OWNER TO "supabase_auth_admin";


COMMENT ON TABLE "auth"."identities" IS 'Auth: Stores identities associated to a user.';



COMMENT ON COLUMN "auth"."identities"."email" IS 'Auth: Email is a generated column that references the optional email property in the identity_data';



CREATE TABLE IF NOT EXISTS "auth"."instances" (
    "id" "uuid" NOT NULL,
    "uuid" "uuid",
    "raw_base_config" "text",
    "created_at" timestamp with time zone,
    "updated_at" timestamp with time zone
);


ALTER TABLE "auth"."instances" OWNER TO "supabase_auth_admin";


COMMENT ON TABLE "auth"."instances" IS 'Auth: Manages users across multiple sites.';



CREATE TABLE IF NOT EXISTS "auth"."mfa_amr_claims" (
    "session_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone NOT NULL,
    "updated_at" timestamp with time zone NOT NULL,
    "authentication_method" "text" NOT NULL,
    "id" "uuid" NOT NULL
);


ALTER TABLE "auth"."mfa_amr_claims" OWNER TO "supabase_auth_admin";


COMMENT ON TABLE "auth"."mfa_amr_claims" IS 'auth: stores authenticator method reference claims for multi factor authentication';



CREATE TABLE IF NOT EXISTS "auth"."mfa_challenges" (
    "id" "uuid" NOT NULL,
    "factor_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone NOT NULL,
    "verified_at" timestamp with time zone,
    "ip_address" "inet" NOT NULL,
    "otp_code" "text",
    "web_authn_session_data" "jsonb"
);


ALTER TABLE "auth"."mfa_challenges" OWNER TO "supabase_auth_admin";


COMMENT ON TABLE "auth"."mfa_challenges" IS 'auth: stores metadata about challenge requests made';



CREATE TABLE IF NOT EXISTS "auth"."mfa_factors" (
    "id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "friendly_name" "text",
    "factor_type" "auth"."factor_type" NOT NULL,
    "status" "auth"."factor_status" NOT NULL,
    "created_at" timestamp with time zone NOT NULL,
    "updated_at" timestamp with time zone NOT NULL,
    "secret" "text",
    "phone" "text",
    "last_challenged_at" timestamp with time zone,
    "web_authn_credential" "jsonb",
    "web_authn_aaguid" "uuid",
    "last_webauthn_challenge_data" "jsonb"
);


ALTER TABLE "auth"."mfa_factors" OWNER TO "supabase_auth_admin";


COMMENT ON TABLE "auth"."mfa_factors" IS 'auth: stores metadata about factors';



COMMENT ON COLUMN "auth"."mfa_factors"."last_webauthn_challenge_data" IS 'Stores the latest WebAuthn challenge data including attestation/assertion for customer verification';



CREATE TABLE IF NOT EXISTS "auth"."mfa_recovery_code_sets" (
    "id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "mfa_factor_id" "uuid" NOT NULL,
    "failed_verification_count" integer DEFAULT 0 NOT NULL,
    "verification_locked_until" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "mfa_recovery_code_sets_failed_verification_count_check" CHECK (("failed_verification_count" >= 0))
);


ALTER TABLE "auth"."mfa_recovery_code_sets" OWNER TO "supabase_auth_admin";


CREATE TABLE IF NOT EXISTS "auth"."mfa_recovery_codes" (
    "id" "uuid" NOT NULL,
    "mfa_recovery_code_set_id" "uuid" NOT NULL,
    "code_hash" "text" NOT NULL,
    "consumed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "auth"."mfa_recovery_codes" OWNER TO "supabase_auth_admin";


CREATE TABLE IF NOT EXISTS "auth"."oauth_authorizations" (
    "id" "uuid" NOT NULL,
    "authorization_id" "text" NOT NULL,
    "client_id" "uuid" NOT NULL,
    "user_id" "uuid",
    "redirect_uri" "text" NOT NULL,
    "scope" "text" NOT NULL,
    "state" "text",
    "resource" "text",
    "code_challenge" "text",
    "code_challenge_method" "auth"."code_challenge_method",
    "response_type" "auth"."oauth_response_type" DEFAULT 'code'::"auth"."oauth_response_type" NOT NULL,
    "status" "auth"."oauth_authorization_status" DEFAULT 'pending'::"auth"."oauth_authorization_status" NOT NULL,
    "authorization_code" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone DEFAULT ("now"() + '00:03:00'::interval) NOT NULL,
    "approved_at" timestamp with time zone,
    "nonce" "text",
    CONSTRAINT "oauth_authorizations_authorization_code_length" CHECK (("char_length"("authorization_code") <= 255)),
    CONSTRAINT "oauth_authorizations_code_challenge_length" CHECK (("char_length"("code_challenge") <= 128)),
    CONSTRAINT "oauth_authorizations_expires_at_future" CHECK (("expires_at" > "created_at")),
    CONSTRAINT "oauth_authorizations_nonce_length" CHECK (("char_length"("nonce") <= 255)),
    CONSTRAINT "oauth_authorizations_redirect_uri_length" CHECK (("char_length"("redirect_uri") <= 2048)),
    CONSTRAINT "oauth_authorizations_resource_length" CHECK (("char_length"("resource") <= 2048)),
    CONSTRAINT "oauth_authorizations_scope_length" CHECK (("char_length"("scope") <= 4096)),
    CONSTRAINT "oauth_authorizations_state_length" CHECK (("char_length"("state") <= 4096))
);


ALTER TABLE "auth"."oauth_authorizations" OWNER TO "supabase_auth_admin";


CREATE TABLE IF NOT EXISTS "auth"."oauth_client_states" (
    "id" "uuid" NOT NULL,
    "provider_type" "text" NOT NULL,
    "code_verifier" "text",
    "created_at" timestamp with time zone NOT NULL
);


ALTER TABLE "auth"."oauth_client_states" OWNER TO "supabase_auth_admin";


COMMENT ON TABLE "auth"."oauth_client_states" IS 'Stores OAuth states for third-party provider authentication flows where Supabase acts as the OAuth client.';



CREATE TABLE IF NOT EXISTS "auth"."oauth_clients" (
    "id" "uuid" NOT NULL,
    "client_secret_hash" "text",
    "registration_type" "auth"."oauth_registration_type" NOT NULL,
    "redirect_uris" "text" NOT NULL,
    "grant_types" "text" NOT NULL,
    "client_name" "text",
    "client_uri" "text",
    "logo_uri" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "deleted_at" timestamp with time zone,
    "client_type" "auth"."oauth_client_type" DEFAULT 'confidential'::"auth"."oauth_client_type" NOT NULL,
    "token_endpoint_auth_method" "text" NOT NULL,
    CONSTRAINT "oauth_clients_client_name_length" CHECK (("char_length"("client_name") <= 1024)),
    CONSTRAINT "oauth_clients_client_uri_length" CHECK (("char_length"("client_uri") <= 2048)),
    CONSTRAINT "oauth_clients_logo_uri_length" CHECK (("char_length"("logo_uri") <= 2048)),
    CONSTRAINT "oauth_clients_token_endpoint_auth_method_check" CHECK (("token_endpoint_auth_method" = ANY (ARRAY['client_secret_basic'::"text", 'client_secret_post'::"text", 'none'::"text"])))
);


ALTER TABLE "auth"."oauth_clients" OWNER TO "supabase_auth_admin";


CREATE TABLE IF NOT EXISTS "auth"."oauth_consents" (
    "id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "client_id" "uuid" NOT NULL,
    "scopes" "text" NOT NULL,
    "granted_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "revoked_at" timestamp with time zone,
    CONSTRAINT "oauth_consents_revoked_after_granted" CHECK ((("revoked_at" IS NULL) OR ("revoked_at" >= "granted_at"))),
    CONSTRAINT "oauth_consents_scopes_length" CHECK (("char_length"("scopes") <= 2048)),
    CONSTRAINT "oauth_consents_scopes_not_empty" CHECK (("char_length"(TRIM(BOTH FROM "scopes")) > 0))
);


ALTER TABLE "auth"."oauth_consents" OWNER TO "supabase_auth_admin";


CREATE TABLE IF NOT EXISTS "auth"."one_time_tokens" (
    "id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "token_type" "auth"."one_time_token_type" NOT NULL,
    "token_hash" "text" NOT NULL,
    "relates_to" "text" NOT NULL,
    "created_at" timestamp without time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp without time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone,
    "link_token_hash" "text",
    CONSTRAINT "one_time_tokens_token_hash_check" CHECK (("char_length"("token_hash") > 0))
);


ALTER TABLE "auth"."one_time_tokens" OWNER TO "supabase_auth_admin";


CREATE TABLE IF NOT EXISTS "auth"."refresh_tokens" (
    "instance_id" "uuid",
    "id" bigint NOT NULL,
    "token" character varying(255),
    "user_id" character varying(255),
    "revoked" boolean,
    "created_at" timestamp with time zone,
    "updated_at" timestamp with time zone,
    "parent" character varying(255),
    "session_id" "uuid"
);


ALTER TABLE "auth"."refresh_tokens" OWNER TO "supabase_auth_admin";


COMMENT ON TABLE "auth"."refresh_tokens" IS 'Auth: Store of tokens used to refresh JWT tokens once they expire.';



CREATE SEQUENCE IF NOT EXISTS "auth"."refresh_tokens_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE "auth"."refresh_tokens_id_seq" OWNER TO "supabase_auth_admin";


ALTER SEQUENCE "auth"."refresh_tokens_id_seq" OWNED BY "auth"."refresh_tokens"."id";



CREATE TABLE IF NOT EXISTS "auth"."saml_providers" (
    "id" "uuid" NOT NULL,
    "sso_provider_id" "uuid" NOT NULL,
    "entity_id" "text" NOT NULL,
    "metadata_xml" "text" NOT NULL,
    "metadata_url" "text",
    "attribute_mapping" "jsonb",
    "created_at" timestamp with time zone,
    "updated_at" timestamp with time zone,
    "name_id_format" "text",
    "dedicated_scope" boolean,
    CONSTRAINT "entity_id not empty" CHECK (("char_length"("entity_id") > 0)),
    CONSTRAINT "metadata_url not empty" CHECK ((("metadata_url" = NULL::"text") OR ("char_length"("metadata_url") > 0))),
    CONSTRAINT "metadata_xml not empty" CHECK (("char_length"("metadata_xml") > 0))
);


ALTER TABLE "auth"."saml_providers" OWNER TO "supabase_auth_admin";


COMMENT ON TABLE "auth"."saml_providers" IS 'Auth: Manages SAML Identity Provider connections.';



CREATE TABLE IF NOT EXISTS "auth"."saml_relay_states" (
    "id" "uuid" NOT NULL,
    "sso_provider_id" "uuid" NOT NULL,
    "request_id" "text" NOT NULL,
    "for_email" "text",
    "redirect_to" "text",
    "created_at" timestamp with time zone,
    "updated_at" timestamp with time zone,
    "flow_state_id" "uuid",
    CONSTRAINT "request_id not empty" CHECK (("char_length"("request_id") > 0))
);


ALTER TABLE "auth"."saml_relay_states" OWNER TO "supabase_auth_admin";


COMMENT ON TABLE "auth"."saml_relay_states" IS 'Auth: Contains SAML Relay State information for each Service Provider initiated login.';



CREATE TABLE IF NOT EXISTS "auth"."schema_migrations" (
    "version" character varying(255) NOT NULL
);


ALTER TABLE "auth"."schema_migrations" OWNER TO "supabase_auth_admin";


COMMENT ON TABLE "auth"."schema_migrations" IS 'Auth: Manages updates to the auth system.';



CREATE TABLE IF NOT EXISTS "auth"."scim_tokens" (
    "id" "uuid" NOT NULL,
    "sso_provider_id" "uuid" NOT NULL,
    "token_hash" "text" NOT NULL,
    "prefix" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone,
    "revoked_at" timestamp with time zone,
    "last_used_at" timestamp with time zone,
    CONSTRAINT "scim_tokens_expires_at_future" CHECK ((("expires_at" IS NULL) OR ("expires_at" > "created_at"))),
    CONSTRAINT "scim_tokens_revoked_after_created" CHECK ((("revoked_at" IS NULL) OR ("revoked_at" >= "created_at"))),
    CONSTRAINT "scim_tokens_token_hash_check" CHECK (("token_hash" ~ '^[0-9a-f]{64}$'::"text"))
);


ALTER TABLE "auth"."scim_tokens" OWNER TO "supabase_auth_admin";


CREATE TABLE IF NOT EXISTS "auth"."scim_users" (
    "id" "uuid" NOT NULL,
    "sso_provider_id" "uuid" NOT NULL,
    "user_id" "uuid",
    "resource" "jsonb" NOT NULL,
    "user_name" "text" GENERATED ALWAYS AS ("lower"(("resource" ->> 'userName'::"text"))) STORED NOT NULL,
    "external_id" "text" GENERATED ALWAYS AS (("resource" ->> 'externalId'::"text")) STORED,
    "active" boolean GENERATED ALWAYS AS (COALESCE((("resource" ->> 'active'::"text"))::boolean, true)) STORED NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "deleted_at" timestamp with time zone
);


ALTER TABLE "auth"."scim_users" OWNER TO "supabase_auth_admin";


CREATE TABLE IF NOT EXISTS "auth"."sessions" (
    "id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone,
    "updated_at" timestamp with time zone,
    "factor_id" "uuid",
    "aal" "auth"."aal_level",
    "not_after" timestamp with time zone,
    "refreshed_at" timestamp without time zone,
    "user_agent" "text",
    "ip" "inet",
    "tag" "text",
    "oauth_client_id" "uuid",
    "refresh_token_hmac_key" "text",
    "refresh_token_counter" bigint,
    "scopes" "text",
    CONSTRAINT "sessions_scopes_length" CHECK (("char_length"("scopes") <= 4096))
);


ALTER TABLE "auth"."sessions" OWNER TO "supabase_auth_admin";


COMMENT ON TABLE "auth"."sessions" IS 'Auth: Stores session data associated to a user.';



COMMENT ON COLUMN "auth"."sessions"."not_after" IS 'Auth: Not after is a nullable column that contains a timestamp after which the session should be regarded as expired.';



COMMENT ON COLUMN "auth"."sessions"."refresh_token_hmac_key" IS 'Holds a HMAC-SHA256 key used to sign refresh tokens for this session.';



COMMENT ON COLUMN "auth"."sessions"."refresh_token_counter" IS 'Holds the ID (counter) of the last issued refresh token.';



CREATE TABLE IF NOT EXISTS "auth"."sso_domains" (
    "id" "uuid" NOT NULL,
    "sso_provider_id" "uuid" NOT NULL,
    "domain" "text" NOT NULL,
    "created_at" timestamp with time zone,
    "updated_at" timestamp with time zone,
    CONSTRAINT "domain not empty" CHECK (("char_length"("domain") > 0))
);


ALTER TABLE "auth"."sso_domains" OWNER TO "supabase_auth_admin";


COMMENT ON TABLE "auth"."sso_domains" IS 'Auth: Manages SSO email address domain mapping to an SSO Identity Provider.';



CREATE TABLE IF NOT EXISTS "auth"."sso_providers" (
    "id" "uuid" NOT NULL,
    "resource_id" "text",
    "created_at" timestamp with time zone,
    "updated_at" timestamp with time zone,
    "disabled" boolean,
    CONSTRAINT "resource_id not empty" CHECK ((("resource_id" = NULL::"text") OR ("char_length"("resource_id") > 0)))
);


ALTER TABLE "auth"."sso_providers" OWNER TO "supabase_auth_admin";


COMMENT ON TABLE "auth"."sso_providers" IS 'Auth: Manages SSO identity provider information; see saml_providers for SAML.';



COMMENT ON COLUMN "auth"."sso_providers"."resource_id" IS 'Auth: Uniquely identifies a SSO provider according to a user-chosen resource ID (case insensitive), useful in infrastructure as code.';



CREATE TABLE IF NOT EXISTS "auth"."users" (
    "instance_id" "uuid",
    "id" "uuid" NOT NULL,
    "aud" character varying(255),
    "role" character varying(255),
    "email" character varying(255),
    "encrypted_password" character varying(255),
    "email_confirmed_at" timestamp with time zone,
    "invited_at" timestamp with time zone,
    "confirmation_token" character varying(255),
    "confirmation_sent_at" timestamp with time zone,
    "recovery_token" character varying(255),
    "recovery_sent_at" timestamp with time zone,
    "email_change_token_new" character varying(255),
    "email_change" character varying(255),
    "email_change_sent_at" timestamp with time zone,
    "last_sign_in_at" timestamp with time zone,
    "raw_app_meta_data" "jsonb",
    "raw_user_meta_data" "jsonb",
    "is_super_admin" boolean,
    "created_at" timestamp with time zone,
    "updated_at" timestamp with time zone,
    "phone" "text" DEFAULT NULL::character varying,
    "phone_confirmed_at" timestamp with time zone,
    "phone_change" "text" DEFAULT ''::character varying,
    "phone_change_token" character varying(255) DEFAULT ''::character varying,
    "phone_change_sent_at" timestamp with time zone,
    "confirmed_at" timestamp with time zone GENERATED ALWAYS AS (LEAST("email_confirmed_at", "phone_confirmed_at")) STORED,
    "email_change_token_current" character varying(255) DEFAULT ''::character varying,
    "email_change_confirm_status" smallint DEFAULT 0,
    "banned_until" timestamp with time zone,
    "reauthentication_token" character varying(255) DEFAULT ''::character varying,
    "reauthentication_sent_at" timestamp with time zone,
    "is_sso_user" boolean DEFAULT false NOT NULL,
    "deleted_at" timestamp with time zone,
    "is_anonymous" boolean DEFAULT false NOT NULL,
    CONSTRAINT "users_email_change_confirm_status_check" CHECK ((("email_change_confirm_status" >= 0) AND ("email_change_confirm_status" <= 2)))
);


ALTER TABLE "auth"."users" OWNER TO "supabase_auth_admin";


COMMENT ON TABLE "auth"."users" IS 'Auth: Stores user login data within a secure schema.';



COMMENT ON COLUMN "auth"."users"."is_sso_user" IS 'Auth: Set this column to true when the account comes from SSO. These accounts can have duplicate emails.';



CREATE TABLE IF NOT EXISTS "auth"."webauthn_challenges" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid",
    "challenge_type" "text" NOT NULL,
    "session_data" "jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    CONSTRAINT "webauthn_challenges_challenge_type_check" CHECK (("challenge_type" = ANY (ARRAY['signup'::"text", 'registration'::"text", 'authentication'::"text"])))
);


ALTER TABLE "auth"."webauthn_challenges" OWNER TO "supabase_auth_admin";


CREATE TABLE IF NOT EXISTS "auth"."webauthn_credentials" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "credential_id" "bytea" NOT NULL,
    "public_key" "bytea" NOT NULL,
    "attestation_type" "text" DEFAULT ''::"text" NOT NULL,
    "aaguid" "uuid",
    "sign_count" bigint DEFAULT 0 NOT NULL,
    "transports" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "backup_eligible" boolean DEFAULT false NOT NULL,
    "backed_up" boolean DEFAULT false NOT NULL,
    "friendly_name" "text" DEFAULT ''::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_used_at" timestamp with time zone
);


ALTER TABLE "auth"."webauthn_credentials" OWNER TO "supabase_auth_admin";


CREATE TABLE IF NOT EXISTS "public"."achievements" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "key" "text" NOT NULL,
    "name" "text" NOT NULL,
    "description" "text" NOT NULL,
    "icon" "text" NOT NULL,
    "points_bonus" integer DEFAULT 0 NOT NULL,
    "sort_order" integer DEFAULT 100 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "achievements_points_bonus_check" CHECK (("points_bonus" >= 0))
);


ALTER TABLE "public"."achievements" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."agent_auth_codes" (
    "code_hash" "text" NOT NULL,
    "grant_id" "uuid" NOT NULL,
    "client_id" "uuid" NOT NULL,
    "redirect_uri" "text" NOT NULL,
    "code_challenge" "text" NOT NULL,
    "resource" "text" NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "used_at" timestamp with time zone
);


ALTER TABLE "public"."agent_auth_codes" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."agent_clients" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "client_name" "text" NOT NULL,
    "redirect_uris" "text"[] NOT NULL,
    "software_id" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "agent_clients_client_name_check" CHECK ((("char_length"("client_name") >= 1) AND ("char_length"("client_name") <= 120))),
    CONSTRAINT "agent_clients_redirect_uris_check" CHECK ((("cardinality"("redirect_uris") >= 0) AND ("cardinality"("redirect_uris") <= 10)))
);


ALTER TABLE "public"."agent_clients" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."agent_grants" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "client_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "tenant_id" "uuid",
    "label" "text" NOT NULL,
    "capability_groups" "text"[],
    "location_ids" "uuid"[],
    "limits" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "stopped_at" timestamp with time zone,
    "stopped_by" "uuid",
    "revoked_at" timestamp with time zone,
    "revoked_by" "uuid",
    "revoke_reason" "text",
    "expires_at" timestamp with time zone DEFAULT ("now"() + '90 days'::interval) NOT NULL,
    "last_used_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "agent_grants_label_check" CHECK ((("char_length"("label") >= 1) AND ("char_length"("label") <= 120)))
);


ALTER TABLE "public"."agent_grants" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."agent_operations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid",
    "grant_id" "uuid",
    "actor_user_id" "uuid" NOT NULL,
    "client_label" "text",
    "command" "text" NOT NULL,
    "idempotency_key" "text" NOT NULL,
    "target_key" "text",
    "summary" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "request" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "status" "text" DEFAULT 'queued'::"text" NOT NULL,
    "result" "jsonb",
    "error" "text",
    "reported_approval" "jsonb",
    "authorization_basis" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "lease_until" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "completed_at" timestamp with time zone,
    CONSTRAINT "agent_operations_status_check" CHECK (("status" = ANY (ARRAY['queued'::"text", 'running'::"text", 'succeeded'::"text", 'failed'::"text", 'blocked'::"text", 'needs_reconciliation'::"text", 'cancelled'::"text"])))
);


ALTER TABLE "public"."agent_operations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."agent_tokens" (
    "token_hash" "text" NOT NULL,
    "grant_id" "uuid" NOT NULL,
    "kind" "text" NOT NULL,
    "audience" "text" NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "revoked_at" timestamp with time zone,
    "replaced_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "agent_tokens_kind_check" CHECK (("kind" = ANY (ARRAY['access'::"text", 'refresh'::"text"])))
);


ALTER TABLE "public"."agent_tokens" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."assistant_interactions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid",
    "user_id" "uuid" NOT NULL,
    "role" "text" NOT NULL,
    "question" "text" NOT NULL,
    "answer" "text",
    "tools" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "outcome" "text" NOT NULL,
    "rating" smallint,
    "review_status" "text" DEFAULT 'open'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "assistant_interactions_outcome_check" CHECK (("outcome" = ANY (ARRAY['answered'::"text", 'unsure'::"text", 'error'::"text"]))),
    CONSTRAINT "assistant_interactions_question_check" CHECK (("char_length"("question") <= 1000)),
    CONSTRAINT "assistant_interactions_rating_check" CHECK (("rating" = ANY (ARRAY['-1'::integer, 1]))),
    CONSTRAINT "assistant_interactions_review_status_check" CHECK (("review_status" = ANY (ARRAY['open'::"text", 'resolved'::"text", 'dismissed'::"text"]))),
    CONSTRAINT "assistant_interactions_role_check" CHECK (("role" = ANY (ARRAY['owner'::"text", 'admin'::"text", 'coach'::"text", 'hq'::"text"])))
);


ALTER TABLE "public"."assistant_interactions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."assistant_knowledge" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid",
    "question" "text" NOT NULL,
    "answer" "text" NOT NULL,
    "source_interaction_id" "uuid",
    "created_by" "uuid" NOT NULL,
    "active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "assistant_knowledge_answer_check" CHECK (("char_length"("answer") <= 4000)),
    CONSTRAINT "assistant_knowledge_question_check" CHECK (("char_length"("question") <= 500))
);


ALTER TABLE "public"."assistant_knowledge" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."booking_creation_requests" (
    "tenant_id" "uuid" NOT NULL,
    "actor_id" "uuid" NOT NULL,
    "request_id" "uuid" NOT NULL,
    "payload" "jsonb" NOT NULL,
    "booking_id" "uuid" NOT NULL
);


ALTER TABLE "public"."booking_creation_requests" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."booking_friend_requests" (
    "tenant_id" "uuid" NOT NULL,
    "actor_id" "uuid" NOT NULL,
    "request_id" "uuid" NOT NULL,
    "payload" "jsonb" NOT NULL,
    "result" "jsonb" NOT NULL
);


ALTER TABLE "public"."booking_friend_requests" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."bookings" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "kid_id" "uuid",
    "coach_id" "uuid",
    "session_type_id" "uuid" NOT NULL,
    "scheduled_start" timestamp with time zone NOT NULL,
    "scheduled_end" timestamp with time zone NOT NULL,
    "cage_number" "text",
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "attended_at" timestamp with time zone,
    "cancelled_at" timestamp with time zone,
    "cancellation_reason" "text",
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "session_credit_restored" boolean DEFAULT false NOT NULL,
    "is_guest" boolean DEFAULT false NOT NULL,
    "guest_name" "text",
    "guest_phone" "text",
    "guest_email" "text",
    "actual_coach_id" "uuid",
    "crm_prospect_id" "uuid",
    "lead_appointment_id" "uuid",
    CONSTRAINT "bookings_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'confirmed'::"text", 'completed'::"text", 'cancelled'::"text", 'no_show'::"text"]))),
    CONSTRAINT "bookings_time_order" CHECK (("scheduled_end" > "scheduled_start"))
);


ALTER TABLE "public"."bookings" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."booking_instructor_attribution" WITH ("security_invoker"='true') AS
 SELECT "id" AS "booking_id",
    "tenant_id",
    "location_id",
    "kid_id",
    "session_type_id",
    "scheduled_start",
    "scheduled_end",
    "coach_id" AS "scheduled_coach_id",
    "actual_coach_id",
    "status",
    "attended_at"
   FROM "public"."bookings";


ALTER VIEW "public"."booking_instructor_attribution" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."booking_instructor_history" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "booking_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "previous_coach_id" "uuid",
    "actual_coach_id" "uuid",
    "actor_id" "uuid" NOT NULL,
    "reason" "text" NOT NULL,
    "recorded_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."booking_instructor_history" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."booking_reminder_log" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "booking_id" "uuid" NOT NULL,
    "reminder_type" "text" NOT NULL,
    "sent_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "booking_reminder_log_reminder_type_check" CHECK (("reminder_type" = ANY (ARRAY['24h'::"text", '2h'::"text"])))
);


ALTER TABLE "public"."booking_reminder_log" OWNER TO "postgres";


COMMENT ON TABLE "public"."booking_reminder_log" IS 'One row per (booking, reminder_type) — the idempotency gate for the
send-booking-reminders Edge Function. The unique constraint on
(booking_id, reminder_type) ensures a booking never receives the same
reminder twice, regardless of how many times the cron fires.';



CREATE TABLE IF NOT EXISTS "public"."booking_series" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "kid_id" "uuid" NOT NULL,
    "session_type_id" "uuid" NOT NULL,
    "created_by" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "request_id" "uuid" NOT NULL
);


ALTER TABLE "public"."booking_series" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."booking_series_occurrences" (
    "booking_id" "uuid" NOT NULL,
    "series_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "occurrence_number" integer NOT NULL,
    "original_start" timestamp with time zone NOT NULL,
    CONSTRAINT "booking_series_occurrences_occurrence_number_check" CHECK (("occurrence_number" > 0))
);


ALTER TABLE "public"."booking_series_occurrences" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."camp_draft_receipts" (
    "tenant_id" "uuid" NOT NULL,
    "actor_id" "uuid" NOT NULL,
    "request_id" "uuid" NOT NULL,
    "event_id" "uuid" NOT NULL,
    "payload" "jsonb" NOT NULL
);


ALTER TABLE "public"."camp_draft_receipts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."camp_enrollments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "event_id" "uuid" NOT NULL,
    "confirmation_id" "uuid" NOT NULL,
    "kid_id" "uuid" NOT NULL,
    "fulfilled_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."camp_enrollments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."camp_event_days" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "event_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "day_number" integer NOT NULL,
    "starts_at" timestamp with time zone NOT NULL,
    "ends_at" timestamp with time zone NOT NULL,
    "cage_number" "text",
    CONSTRAINT "camp_event_days_check" CHECK (("ends_at" > "starts_at")),
    CONSTRAINT "camp_event_days_day_number_check" CHECK (("day_number" > 0)),
    CONSTRAINT "camp_event_days_ends_at_check" CHECK ("isfinite"("ends_at")),
    CONSTRAINT "camp_event_days_starts_at_check" CHECK ("isfinite"("starts_at"))
);


ALTER TABLE "public"."camp_event_days" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."camp_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "session_type_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "offering_category" "text" NOT NULL,
    "capacity" integer NOT NULL,
    "status" "text" DEFAULT 'draft'::"text" NOT NULL,
    "version" integer DEFAULT 1 NOT NULL,
    "created_by" "uuid" NOT NULL,
    "updated_by" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "sales_enabled" boolean DEFAULT false NOT NULL,
    "financial_policy_reference" "text",
    "financial_policy_approved_by" "uuid",
    "financial_policy_approved_at" timestamp with time zone,
    CONSTRAINT "camp_events_capacity_check" CHECK (("capacity" > 0)),
    CONSTRAINT "camp_events_check" CHECK (((NOT "sales_enabled") OR ((NULLIF(TRIM(BOTH FROM "financial_policy_reference"), ''::"text") IS NOT NULL) AND ("financial_policy_approved_by" IS NOT NULL) AND ("financial_policy_approved_at" IS NOT NULL)))),
    CONSTRAINT "camp_events_offering_category_check" CHECK (("offering_category" = ANY (ARRAY['camp'::"text", 'clinic'::"text"]))),
    CONSTRAINT "camp_events_status_check" CHECK (("status" = ANY (ARRAY['draft'::"text", 'ready'::"text", 'archived'::"text"])))
);


ALTER TABLE "public"."camp_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."camp_purchase_confirmations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "event_id" "uuid" NOT NULL,
    "kid_id" "uuid" NOT NULL,
    "external_reference" "text" NOT NULL,
    "status" "text" NOT NULL,
    "confirmed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "camp_purchase_confirmations_status_check" CHECK (("status" = ANY (ARRAY['confirmed'::"text", 'cancelled'::"text", 'refunded'::"text"])))
);


ALTER TABLE "public"."camp_purchase_confirmations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."camp_roster_entries" (
    "booking_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "enrollment_id" "uuid" NOT NULL,
    "day_id" "uuid" NOT NULL
);


ALTER TABLE "public"."camp_roster_entries" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."coach_availability" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "coach_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "day_of_week" integer NOT NULL,
    "start_time" time without time zone NOT NULL,
    "end_time" time without time zone NOT NULL,
    "is_recurring" boolean DEFAULT true NOT NULL,
    "effective_from" "date",
    "effective_until" "date",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "coach_availability_date_order" CHECK ((("effective_until" IS NULL) OR ("effective_from" IS NULL) OR ("effective_until" >= "effective_from"))),
    CONSTRAINT "coach_availability_day_of_week_check" CHECK ((("day_of_week" >= 0) AND ("day_of_week" <= 6))),
    CONSTRAINT "coach_availability_time_order" CHECK (("end_time" > "start_time"))
);


ALTER TABLE "public"."coach_availability" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."coach_locations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "coach_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "is_primary" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."coach_locations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."coach_messages" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "video_id" "uuid",
    "sender_user_id" "uuid" NOT NULL,
    "recipient_family_id" "uuid" NOT NULL,
    "recipient_kid_id" "uuid" NOT NULL,
    "message_text" "text",
    "viewed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "label" "text",
    "sender_display" "text",
    "recipient_coach_user_id" "uuid",
    CONSTRAINT "coach_messages_has_content" CHECK ((("video_id" IS NOT NULL) OR ("message_text" IS NOT NULL))),
    CONSTRAINT "coach_messages_label_check" CHECK ((("label" IS NULL) OR ("label" = ANY (ARRAY['game_footage'::"text", 'home_practice'::"text", 'swing_check'::"text", 'question'::"text", 'other'::"text"]))))
);


ALTER TABLE "public"."coach_messages" OWNER TO "postgres";


COMMENT ON COLUMN "public"."coach_messages"."label" IS 'Composer "tag this clip" choice for parent->coach messages. NULL on coach->parent rows.';



COMMENT ON COLUMN "public"."coach_messages"."sender_display" IS 'Composer "sent from" attribution typed by the parent (e.g. "Mom"). NULL on coach->parent rows.';



COMMENT ON COLUMN "public"."coach_messages"."recipient_coach_user_id" IS 'Explicit coach addressed by a parent->coach message (v0.7 task #120). NULL on coach->parent rows.';



CREATE TABLE IF NOT EXISTS "public"."coaches" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "primary_location_id" "uuid",
    "user_id" "uuid",
    "first_name" "text" NOT NULL,
    "last_name" "text" NOT NULL,
    "specialty" "text",
    "bio" "text",
    "avatar_url" "text",
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "capabilities" "jsonb" DEFAULT '{"preset": "instructor"}'::"jsonb" NOT NULL,
    "original_hire_date" "date",
    CONSTRAINT "coaches_capabilities_preset_check" CHECK ((("capabilities" ->> 'preset'::"text") = ANY (ARRAY['instructor'::"text", 'staff'::"text"])))
);


ALTER TABLE "public"."coaches" OWNER TO "postgres";


COMMENT ON COLUMN "public"."coaches"."original_hire_date" IS 'Verified original employment date; never inferred from account creation.';



CREATE TABLE IF NOT EXISTS "public"."coaching_audit" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "actor_id" "uuid" NOT NULL,
    "action" "text" NOT NULL,
    "record_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."coaching_audit" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."coaching_measurements" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "kid_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "booking_id" "uuid" NOT NULL,
    "recorded_by" "uuid" NOT NULL,
    "recorded_on" "date" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "average_ev" numeric NOT NULL,
    "peak_ev" numeric NOT NULL,
    "unit" "text" NOT NULL,
    "source" "text" DEFAULT 'manual'::"text" NOT NULL,
    "replaces_id" "uuid",
    "correction_reason" "text",
    CONSTRAINT "coaching_measurements_average_ev_check" CHECK ((("average_ev" > (0)::numeric) AND ("average_ev" <= (400)::numeric))),
    CONSTRAINT "coaching_measurements_check" CHECK ((("peak_ev" >= "average_ev") AND ("peak_ev" <= (400)::numeric))),
    CONSTRAINT "coaching_measurements_check1" CHECK (((("replaces_id" IS NULL) AND ("correction_reason" IS NULL)) OR (("replaces_id" IS NOT NULL) AND (("length"(TRIM(BOTH FROM "correction_reason")) >= 1) AND ("length"(TRIM(BOTH FROM "correction_reason")) <= 1000))))),
    CONSTRAINT "coaching_measurements_source_check" CHECK (("source" = 'manual'::"text")),
    CONSTRAINT "coaching_measurements_unit_check" CHECK (("unit" = ANY (ARRAY['mph'::"text", 'km/h'::"text"])))
);


ALTER TABLE "public"."coaching_measurements" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."coaching_write_receipts" (
    "actor_id" "uuid" NOT NULL,
    "request_id" "uuid" NOT NULL,
    "kind" "text" NOT NULL,
    "subject" "uuid" NOT NULL,
    "payload" "jsonb" NOT NULL,
    "result" "jsonb" NOT NULL
);


ALTER TABLE "public"."coaching_write_receipts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_actions" (
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "key" "text" NOT NULL,
    "thread_id" "uuid",
    "payload" "jsonb" NOT NULL,
    "state" "text" DEFAULT 'committed'::"text" NOT NULL,
    "result" "jsonb",
    "actor" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."crm_actions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_activity" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "thread_id" "uuid",
    "actor" "uuid",
    "kind" "text" NOT NULL,
    "evidence" "jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."crm_activity" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_channel_connection_leases" (
    "location_id" "uuid" NOT NULL,
    "lease_id" "uuid" NOT NULL,
    "expires_at" timestamp with time zone NOT NULL
);


ALTER TABLE "public"."crm_channel_connection_leases" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_channel_connections" (
    "location_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "revision" integer DEFAULT 1 NOT NULL,
    "info" "jsonb" NOT NULL,
    "encrypted_credential" "text" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "crm_channel_connections_info_check" CHECK (("jsonb_typeof"("info") = 'object'::"text")),
    CONSTRAINT "crm_channel_connections_revision_check" CHECK (("revision" > 0))
);


ALTER TABLE "public"."crm_channel_connections" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_channel_diagnostics" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "channel" "text" NOT NULL,
    "action" "text" NOT NULL,
    "stage" "text" NOT NULL,
    "outcome" "text" NOT NULL,
    "category" "text" NOT NULL,
    "actor_id" "uuid",
    "system_identity" "text",
    "correlation_id" "uuid" NOT NULL,
    "evidence_id" "uuid",
    CONSTRAINT "crm_channel_diagnostics_action_check" CHECK (("action" = ANY (ARRAY['authorize'::"text", 'configure'::"text", 'health'::"text", 'disconnect'::"text", 'connect'::"text", 'sync'::"text", 'reply'::"text", 'reconcile'::"text", 'revoke'::"text", 'oauth'::"text", 'refresh'::"text", 'worker'::"text", 'dispatch'::"text", 'callback'::"text"]))),
    CONSTRAINT "crm_channel_diagnostics_category_check" CHECK (("category" = ANY (ARRAY['none'::"text", 'access'::"text", 'authorization'::"text", 'configuration'::"text", 'conflict'::"text", 'policy'::"text", 'provider'::"text", 'persistence'::"text", 'uncertain'::"text", 'platform'::"text"]))),
    CONSTRAINT "crm_channel_diagnostics_channel_check" CHECK (("channel" = ANY (ARRAY['twilio'::"text", 'gmail'::"text"]))),
    CONSTRAINT "crm_channel_diagnostics_check" CHECK (((("actor_id" IS NOT NULL) AND ("system_identity" IS NULL)) OR (("actor_id" IS NULL) AND ("system_identity" IS NOT NULL)))),
    CONSTRAINT "crm_channel_diagnostics_outcome_check" CHECK (("outcome" = ANY (ARRAY['started'::"text", 'succeeded'::"text", 'failed'::"text", 'blocked'::"text", 'unknown'::"text", 'accepted'::"text", 'rejected'::"text"]))),
    CONSTRAINT "crm_channel_diagnostics_stage_check" CHECK (("stage" = ANY (ARRAY['request'::"text", 'verification'::"text", 'inventory'::"text", 'routing'::"text", 'persistence'::"text", 'consent'::"text", 'token'::"text", 'profile'::"text", 'identity'::"text", 'storage'::"text", 'refresh'::"text", 'revocation'::"text", 'prepare'::"text", 'begin'::"text", 'finish'::"text", 'signature'::"text", 'evidence'::"text", 'cleanup'::"text"]))),
    CONSTRAINT "crm_channel_diagnostics_system_identity_check" CHECK (("system_identity" = ANY (ARRAY['worker'::"text", 'provider'::"text"])))
);


ALTER TABLE "public"."crm_channel_diagnostics" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_contact_lists" (
    "id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "filters" "jsonb" NOT NULL,
    "version" integer DEFAULT 1 NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "scope" "text" DEFAULT 'private'::"text" NOT NULL,
    CONSTRAINT "crm_contact_lists_filters_check" CHECK (("jsonb_typeof"("filters") = 'object'::"text")),
    CONSTRAINT "crm_contact_lists_name_check" CHECK ((("length"(TRIM(BOTH FROM "name")) >= 1) AND ("length"(TRIM(BOTH FROM "name")) <= 80))),
    CONSTRAINT "crm_contact_lists_scope_check" CHECK (("scope" = ANY (ARRAY['private'::"text", 'location'::"text"])))
);


ALTER TABLE "public"."crm_contact_lists" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_contact_profiles" (
    "location_id" "uuid" NOT NULL,
    "contact_id" "text" NOT NULL,
    "data" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "version" integer DEFAULT 1 NOT NULL,
    "updated_by" "uuid",
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."crm_contact_profiles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_evaluation_openings" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "session_type_id" "uuid" NOT NULL,
    "coach_id" "uuid" NOT NULL,
    "cage_number" "text" NOT NULL,
    "starts_at" timestamp with time zone NOT NULL,
    "ends_at" timestamp with time zone NOT NULL,
    CONSTRAINT "crm_evaluation_openings_check" CHECK (("ends_at" > "starts_at"))
);


ALTER TABLE "public"."crm_evaluation_openings" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_evaluation_services" (
    "location_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "session_type_id" "uuid" NOT NULL
);


ALTER TABLE "public"."crm_evaluation_services" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_google_mailboxes" (
    "location_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "revision" integer DEFAULT 1 NOT NULL,
    "epoch" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "info" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "encrypted_grant" "text",
    "busy_until" timestamp with time zone,
    "lease_id" "uuid",
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."crm_google_mailboxes" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_google_oauth_states" (
    "id" "text" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "actor_id" "uuid" NOT NULL,
    "session_hash" "text" NOT NULL,
    "encrypted_verifier" "text" NOT NULL,
    "redirect_uri" "text" NOT NULL,
    "revision" integer NOT NULL,
    "expires_at" timestamp with time zone DEFAULT ("now"() + '00:10:00'::interval) NOT NULL,
    "correlation_id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    CONSTRAINT "crm_google_oauth_states_id_check" CHECK (("id" ~ '^[a-f0-9]{64}$'::"text"))
);


ALTER TABLE "public"."crm_google_oauth_states" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_google_send_attempts" (
    "id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "epoch" "uuid" NOT NULL,
    "actor_id" "uuid" NOT NULL,
    "message_id" "uuid" NOT NULL,
    "payload_hash" "text" NOT NULL,
    "rfc_message_id" "text" NOT NULL,
    "status" "text" NOT NULL,
    "provider_id" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "crm_google_send_attempts_status_check" CHECK (("status" = ANY (ARRAY['attempting'::"text", 'accepted'::"text", 'rejected'::"text", 'unknown'::"text"])))
);


ALTER TABLE "public"."crm_google_send_attempts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_ingress_events" (
    "provider" "text" NOT NULL,
    "event_id" "text" NOT NULL,
    "location_id" "uuid",
    "source_id" "uuid",
    "payload" "jsonb" NOT NULL,
    "history" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "reason" "text",
    "thread_id" "uuid",
    "received_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."crm_ingress_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_internal_tasks" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "kid_id" "uuid" NOT NULL,
    "kind" "text" DEFAULT 'reevaluation'::"text" NOT NULL,
    "due_at" timestamp with time zone NOT NULL,
    "status" "text" DEFAULT 'due'::"text" NOT NULL,
    "reason" "text" NOT NULL,
    "completed_at" timestamp with time zone
);


ALTER TABLE "public"."crm_internal_tasks" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_lead_appointments" (
    "id" "uuid" NOT NULL,
    "calendar_id" "uuid" NOT NULL,
    "thread_id" "uuid" NOT NULL,
    "token_hash" "text" NOT NULL,
    "request_key" "uuid" NOT NULL,
    "payload" "jsonb" NOT NULL,
    "before_minutes" integer NOT NULL,
    "after_minutes" integer NOT NULL,
    "booking_id" "uuid" NOT NULL,
    "calendar_snapshot" "jsonb" NOT NULL
);


ALTER TABLE "public"."crm_lead_appointments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_lead_booking_limits" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "bucket" "text" NOT NULL,
    "subject_hash" "text" NOT NULL,
    "day" "date" NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "crm_lead_booking_limits_attempts_check" CHECK (("attempts" >= 0)),
    CONSTRAINT "crm_lead_booking_limits_bucket_check" CHECK (("bucket" = ANY (ARRAY['phone'::"text", 'slug'::"text"])))
);


ALTER TABLE "public"."crm_lead_booking_limits" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_lead_calendars" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "slug" "text" NOT NULL,
    "data" "jsonb" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."crm_lead_calendars" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_lead_receipts" (
    "appointment_id" "uuid" NOT NULL,
    "key" "uuid" NOT NULL,
    "payload" "jsonb" NOT NULL,
    "result" "jsonb" NOT NULL
);


ALTER TABLE "public"."crm_lead_receipts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_messaging_actions" (
    "id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "channel" "text" NOT NULL,
    "actor_id" "uuid" NOT NULL,
    "action" "text" NOT NULL,
    "fingerprint" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."crm_messaging_actions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_messaging_attempts" (
    "id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "channel" "text" NOT NULL,
    "generation" "text" NOT NULL,
    "lifecycle_revision" integer NOT NULL,
    "thread_id" "uuid" NOT NULL,
    "actor_id" "uuid" NOT NULL,
    "mode" "text" NOT NULL,
    "endpoint" "text" NOT NULL,
    "fingerprint" "text" NOT NULL,
    "body" "text" NOT NULL,
    "subject" "text",
    "rfc_message_id" "text",
    "sender" "text" NOT NULL,
    "callback_url" "text",
    "provider_id" "text",
    "provider_thread" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "attempted_at" timestamp with time zone,
    "status" "text" NOT NULL,
    CONSTRAINT "crm_messaging_attempts_mode_check" CHECK (("mode" = ANY (ARRAY['test'::"text", 'live'::"text"]))),
    CONSTRAINT "crm_messaging_attempts_status_check" CHECK (("status" = ANY (ARRAY['queued'::"text", 'attempting'::"text", 'accepted'::"text", 'delivered'::"text", 'failed'::"text", 'unknown'::"text", 'received'::"text"])))
);


ALTER TABLE "public"."crm_messaging_attempts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_messaging_channels" (
    "location_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "channel" "text" NOT NULL,
    "mode" "text" DEFAULT 'off'::"text" NOT NULL,
    "resume_mode" "text",
    "generation" "text" NOT NULL,
    "revision" integer DEFAULT 1 NOT NULL,
    "enabled_after" timestamp with time zone DEFAULT "now"() NOT NULL,
    "evidence_after" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone,
    "policy" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "sender" "text" NOT NULL,
    "callback_url" "text",
    "number_sid" "text",
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "crm_messaging_channels_channel_check" CHECK (("channel" = ANY (ARRAY['sms'::"text", 'email'::"text"]))),
    CONSTRAINT "crm_messaging_channels_mode_check" CHECK (("mode" = ANY (ARRAY['off'::"text", 'test'::"text", 'live'::"text", 'paused'::"text"]))),
    CONSTRAINT "crm_messaging_channels_resume_mode_check" CHECK (("resume_mode" = ANY (ARRAY['test'::"text", 'live'::"text"])))
);


ALTER TABLE "public"."crm_messaging_channels" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_messaging_receipts" (
    "location_id" "uuid" NOT NULL,
    "channel" "text" NOT NULL,
    "provider_id" "text" NOT NULL,
    "event_kind" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."crm_messaging_receipts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_messaging_test_recipients" (
    "location_id" "uuid" NOT NULL,
    "channel" "text" NOT NULL,
    "thread_id" "uuid" NOT NULL,
    "endpoint" "text" NOT NULL,
    "generation" "text" NOT NULL,
    "timezone" "text" NOT NULL,
    "approved_by" "uuid" NOT NULL,
    "approved_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."crm_messaging_test_recipients" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_operators" (
    "user_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "access_role" "text" NOT NULL,
    "can_export" boolean DEFAULT false NOT NULL,
    CONSTRAINT "crm_operators_access_role_check" CHECK (("access_role" = ANY (ARRAY['front_desk'::"text", 'manager'::"text", 'corporate'::"text"])))
);


ALTER TABLE "public"."crm_operators" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_pilot_attempts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "location_id" "uuid" NOT NULL,
    "outbox_id" "uuid" NOT NULL,
    "policy_revision" integer NOT NULL,
    "request" "jsonb" NOT NULL,
    "phase" "text" DEFAULT 'prepared'::"text" NOT NULL,
    "result" "jsonb",
    "started_at" timestamp with time zone,
    "finished_at" timestamp with time zone,
    CONSTRAINT "crm_pilot_attempts_phase_check" CHECK (("phase" = ANY (ARRAY['prepared'::"text", 'attempting'::"text", 'finished'::"text", 'blocked'::"text"])))
);


ALTER TABLE "public"."crm_pilot_attempts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_provider_events" (
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "event_key" "text" NOT NULL,
    "provider_sid" "text" NOT NULL,
    "kind" "text" NOT NULL,
    "status" "text",
    "received_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "evidence" "jsonb" NOT NULL
);


ALTER TABLE "public"."crm_provider_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_reminder_intents" (
    "booking_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "due_at" timestamp with time zone NOT NULL,
    "status" "text" DEFAULT 'staff_review'::"text" NOT NULL,
    "revision" integer DEFAULT 1 NOT NULL,
    "reason" "text" DEFAULT 'Separate appointment reminder; no automatic parent outreach'::"text" NOT NULL
);


ALTER TABLE "public"."crm_reminder_intents" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."crm_suite_records" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "kind" "text" NOT NULL,
    "external_key" "text",
    "data" "jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "crm_suite_records_data_check" CHECK (("jsonb_typeof"("data") = 'object'::"text")),
    CONSTRAINT "crm_suite_records_kind_check" CHECK (("kind" = ANY (ARRAY['opportunity'::"text", 'workflow'::"text", 'run'::"text", 'tag'::"text", 'tagging'::"text", 'template'::"text", 'proposal'::"text", 'import'::"text", 'import_task'::"text", 'policy'::"text", 'source'::"text", 'mailbox'::"text", 'email'::"text", 'match'::"text", 'audit'::"text", 'stage'::"text", 'lead_event'::"text", 'assistant_draft'::"text"])))
);


ALTER TABLE "public"."crm_suite_records" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."device_tokens" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "expo_push_token" "text" NOT NULL,
    "platform" "text" NOT NULL,
    "last_seen_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "device_tokens_platform_check" CHECK (("platform" = ANY (ARRAY['ios'::"text", 'android'::"text", 'web'::"text"])))
);


ALTER TABLE "public"."device_tokens" OWNER TO "postgres";


COMMENT ON TABLE "public"."device_tokens" IS 'Expo push tokens, one row per (user, device). Composite uniqueness on
(user_id, expo_push_token) — never a global unique on the token alone, so
the same physical device can switch between accounts without a permanent
409. The client upsert path additionally reassigns any pre-existing row
for the same expo_push_token belonging to a different user_id.';



CREATE TABLE IF NOT EXISTS "public"."families" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "primary_location_id" "uuid",
    "parent_user_id" "uuid",
    "parent_first_name" "text" NOT NULL,
    "parent_last_name" "text" NOT NULL,
    "parent_phone" "text",
    "parent_email" "text" NOT NULL,
    "stripe_customer_id" "text",
    "role" "text" DEFAULT 'parent'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "card_last4" "text",
    "card_brand" "text",
    "card_exp_month" integer,
    "card_exp_year" integer,
    "stripe_connected_customer_id" "text",
    "last_active_at" timestamp with time zone,
    CONSTRAINT "families_role_check" CHECK (("role" = 'parent'::"text"))
);


ALTER TABLE "public"."families" OWNER TO "postgres";


COMMENT ON COLUMN "public"."families"."card_last4" IS 'Last 4 digits of the default card on file (shadow from Stripe)';



COMMENT ON COLUMN "public"."families"."card_brand" IS 'Card network brand (Visa, Mastercard, etc.) — shadow from Stripe';



COMMENT ON COLUMN "public"."families"."card_exp_month" IS 'Card expiry month 1–12 — shadow from Stripe';



COMMENT ON COLUMN "public"."families"."card_exp_year" IS 'Card expiry 4-digit year — shadow from Stripe';



CREATE TABLE IF NOT EXISTS "public"."family_waivers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "family_id" "uuid" NOT NULL,
    "waiver_id" "uuid" NOT NULL,
    "signed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "app_version" "text",
    "ip_address" "text",
    "signature_image_path" "text"
);


ALTER TABLE "public"."family_waivers" OWNER TO "postgres";


COMMENT ON COLUMN "public"."family_waivers"."signature_image_path" IS 'Storage path of the PNG signature captured during staff-led enrollment. Format: waiver-signatures/{tenant_id}/{family_id}/{waiver_id}.png';



CREATE TABLE IF NOT EXISTS "public"."hq_audit_log" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "actor_user_id" "uuid",
    "action" "text" NOT NULL,
    "target_email" "text",
    "ip" "text",
    "metadata" "jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."hq_audit_log" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."hq_invites" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "email" "text" NOT NULL,
    "token_hash" "text" NOT NULL,
    "role" "text" DEFAULT 'super_admin'::"text" NOT NULL,
    "invited_by" "uuid",
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "expires_at" timestamp with time zone DEFAULT ("now"() + '72:00:00'::interval) NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "claimed_at" timestamp with time zone,
    "claimed_by_user_id" "uuid",
    CONSTRAINT "hq_invites_role_check" CHECK (("role" = 'super_admin'::"text")),
    CONSTRAINT "hq_invites_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'claimed'::"text", 'revoked'::"text", 'superseded'::"text", 'expired'::"text"])))
);


ALTER TABLE "public"."hq_invites" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."kid_achievements" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "kid_id" "uuid" NOT NULL,
    "achievement_id" "uuid" NOT NULL,
    "earned_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."kid_achievements" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."kid_capture_links" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "kid_id" "uuid" NOT NULL,
    "capture_source" "text" NOT NULL,
    "third_party_user_id" "text" NOT NULL,
    "external_user_id" "text",
    "third_party_user_password" "text",
    "hittrax_registration_status" boolean,
    "hittrax_release_status" boolean,
    "association_status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "associated_at" timestamp with time zone,
    "removed_at" timestamp with time zone,
    "last_polled_through" timestamp with time zone,
    "last_polled_at" timestamp with time zone,
    "last_poll_error" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "retry_count" integer DEFAULT 0 NOT NULL,
    "next_poll_at" timestamp with time zone,
    CONSTRAINT "kid_capture_links_association_status_check" CHECK (("association_status" = ANY (ARRAY['pending'::"text", 'active'::"text", 'declined'::"text", 'removed'::"text"]))),
    CONSTRAINT "kid_capture_links_capture_source_check" CHECK (("capture_source" = ANY (ARRAY['hittrax'::"text", 'rapsodo'::"text"])))
);


ALTER TABLE "public"."kid_capture_links" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."kid_referral_tracking" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "kid_id" "uuid" NOT NULL,
    "referral_asked" boolean DEFAULT false NOT NULL,
    "referral_asked_at" timestamp with time zone,
    "referral_given" boolean DEFAULT false NOT NULL,
    "referral_given_at" timestamp with time zone,
    "updated_by" "uuid",
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."kid_referral_tracking" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."kid_review_tracking" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "kid_id" "uuid" NOT NULL,
    "review_asked" boolean DEFAULT false NOT NULL,
    "review_asked_at" timestamp with time zone,
    "review_left" boolean DEFAULT false NOT NULL,
    "review_left_at" timestamp with time zone,
    "updated_by" "uuid",
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."kid_review_tracking" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."kid_swing_favorites" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "kid_id" "uuid" NOT NULL,
    "swing_id" "uuid" NOT NULL,
    "parent_user_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."kid_swing_favorites" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."kids" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "family_id" "uuid" NOT NULL,
    "first_name" "text" NOT NULL,
    "last_name" "text",
    "date_of_birth" "date",
    "age_group" "text",
    "primary_position" "text",
    "jersey_number" integer,
    "avatar_url" "text",
    "points_balance" integer DEFAULT 0 NOT NULL,
    "current_streak_days" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "competition_level" "text",
    "birthday" "date",
    "sport_type" "text",
    CONSTRAINT "kids_age_group_check" CHECK ((("age_group" IS NULL) OR ("age_group" = ANY (ARRAY['8U'::"text", '10U'::"text", '12U'::"text", '14U'::"text", 'HS'::"text", 'College'::"text"])))),
    CONSTRAINT "kids_competition_level_check" CHECK ((("competition_level" IS NULL) OR ("competition_level" = ANY (ARRAY['Rec'::"text", 'Travel'::"text", 'Both'::"text"])))),
    CONSTRAINT "kids_current_streak_days_check" CHECK (("current_streak_days" >= 0)),
    CONSTRAINT "kids_points_balance_check" CHECK (("points_balance" >= 0)),
    CONSTRAINT "kids_sport_type_check" CHECK ((("sport_type" IS NULL) OR ("sport_type" = ANY (ARRAY['baseball'::"text", 'softball'::"text", 'both'::"text"]))))
);


ALTER TABLE "public"."kids" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."lesson_ratings" (
    "booking_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "kid_id" "uuid" NOT NULL,
    "recorded_by" "uuid" NOT NULL,
    "submitted_coach_id" "uuid" NOT NULL,
    "score" integer NOT NULL,
    "comment" "text" DEFAULT ''::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "lesson_ratings_comment_check" CHECK (("length"("comment") <= 3000)),
    CONSTRAINT "lesson_ratings_score_check" CHECK ((("score" >= 1) AND ("score" <= 5)))
);


ALTER TABLE "public"."lesson_ratings" OWNER TO "postgres";


COMMENT ON COLUMN "public"."lesson_ratings"."submitted_coach_id" IS 'Actual instructor at submission; reports join current audited booking attribution after corrections.';



CREATE TABLE IF NOT EXISTS "public"."locations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "address" "text",
    "city" "text",
    "state" "text",
    "zip" "text",
    "phone" "text",
    "email" "text",
    "timezone" "text" DEFAULT 'America/Chicago'::"text" NOT NULL,
    "stripe_account_id" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "stripe_onboarding_status" "text" DEFAULT 'not_connected'::"text" NOT NULL,
    "stripe_account_name" "text",
    "stripe_payout_interval" "text",
    "cage_rental_enabled" boolean DEFAULT false NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    CONSTRAINT "locations_stripe_onboarding_status_check" CHECK (("stripe_onboarding_status" = ANY (ARRAY['not_connected'::"text", 'pending'::"text", 'connected'::"text", 'restricted'::"text"])))
);


ALTER TABLE "public"."locations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."marketing_ad_account_links" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "location_id" "uuid" NOT NULL,
    "ad_account_id" "text" NOT NULL,
    "ad_account_name" "text",
    "allow_shared" boolean DEFAULT false NOT NULL,
    "linked_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "marketing_ad_account_links_ad_account_id_format" CHECK (("ad_account_id" ~ '^act_[0-9]+$'::"text"))
);


ALTER TABLE "public"."marketing_ad_account_links" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."marketing_sync_control" (
    "id" boolean DEFAULT true NOT NULL,
    "pause_until" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "marketing_sync_control_id_check" CHECK ("id")
);


ALTER TABLE "public"."marketing_sync_control" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."membership_admin_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "membership_id" "uuid" NOT NULL,
    "event_type" "text" NOT NULL,
    "note" "text",
    "created_by" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."membership_admin_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."membership_billing_date_changes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "membership_id" "uuid" NOT NULL,
    "changed_by_user_id" "uuid" NOT NULL,
    "old_anchor_day" smallint NOT NULL,
    "new_anchor_day" smallint NOT NULL,
    "change_type" "text" NOT NULL,
    "effective_date" "date" NOT NULL,
    "reverted_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "membership_billing_date_changes_change_type_check" CHECK (("change_type" = ANY (ARRAY['one_time'::"text", 'permanent'::"text"]))),
    CONSTRAINT "membership_billing_date_changes_new_anchor_day_check" CHECK ((("new_anchor_day" >= 1) AND ("new_anchor_day" <= 28))),
    CONSTRAINT "membership_billing_date_changes_old_anchor_day_check" CHECK ((("old_anchor_day" >= 1) AND ("old_anchor_day" <= 28)))
);


ALTER TABLE "public"."membership_billing_date_changes" OWNER TO "postgres";


COMMENT ON TABLE "public"."membership_billing_date_changes" IS 'Audit log for staff-initiated recurring billing date changes (one-time or permanent).';



COMMENT ON COLUMN "public"."membership_billing_date_changes"."change_type" IS 'one_time = next invoice only (reverted by stripe-webhook after invoice.payment_succeeded); permanent = all future invoices.';



COMMENT ON COLUMN "public"."membership_billing_date_changes"."reverted_at" IS 'Set by stripe-webhook when a one_time shift is automatically reverted after billing.';



CREATE TABLE IF NOT EXISTS "public"."membership_plans" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "plan_type" "text" NOT NULL,
    "amount_cents" integer NOT NULL,
    "description" "text",
    "sort_order" integer DEFAULT 0 NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "sessions_per_week" integer,
    CONSTRAINT "membership_plans_amount_cents_check" CHECK (("amount_cents" >= 0)),
    CONSTRAINT "membership_plans_plan_type_check" CHECK (("plan_type" = ANY (ARRAY['eft'::"text", 'otc'::"text"]))),
    CONSTRAINT "membership_plans_sessions_per_week_check" CHECK (("sessions_per_week" > 0))
);


ALTER TABLE "public"."membership_plans" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."membership_upgrade_requests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "family_id" "uuid" NOT NULL,
    "membership_id" "uuid" NOT NULL,
    "requested_plan_id" "uuid" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "membership_upgrade_requests_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'approved'::"text", 'declined'::"text"])))
);


ALTER TABLE "public"."membership_upgrade_requests" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."memberships" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "family_id" "uuid" NOT NULL,
    "kid_id" "uuid" NOT NULL,
    "plan_name" "text" NOT NULL,
    "plan_type" "text" NOT NULL,
    "status" "text" DEFAULT 'active'::"text" NOT NULL,
    "amount_cents" integer NOT NULL,
    "billing_anchor_day" smallint,
    "stripe_subscription_id" "text",
    "started_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "cancelled_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "pause_start" "date",
    "pause_end" "date",
    "paused_at" timestamp with time zone,
    "cancel_requested_at" timestamp with time zone,
    "cancel_effective_at" timestamp with time zone,
    "sessions_total" integer,
    "sessions_remaining" integer,
    "next_billing_at" timestamp with time zone,
    "contract_url" "text",
    "sessions_per_week" integer,
    "weekly_sessions_used" integer DEFAULT 0 NOT NULL,
    "weekly_period_start" "date",
    "payment_failed_at" timestamp with time zone,
    "stripe_price_id" "text",
    "cancel_at" timestamp with time zone,
    "payment_failure_count" integer DEFAULT 0 NOT NULL,
    "payment_pause_scheduled_at" timestamp with time zone,
    "payment_paused_reason" "text",
    "expires_at" timestamp with time zone,
    "staff_enrollment_request_id" "uuid",
    "cancellation_reason" "text",
    "competitor_name" "text",
    "exit_interview_requested" boolean DEFAULT false NOT NULL,
    "exit_interview_requested_at" timestamp with time zone,
    "waiver_authorized" boolean DEFAULT false NOT NULL,
    "waiver_authorized_by" "text",
    "waiver_authorized_at" timestamp with time zone,
    CONSTRAINT "memberships_amount_cents_check" CHECK (("amount_cents" >= 0)),
    CONSTRAINT "memberships_billing_anchor_day_check" CHECK ((("billing_anchor_day" >= 1) AND ("billing_anchor_day" <= 28))),
    CONSTRAINT "memberships_cancellation_reason_check" CHECK ((("cancellation_reason" IS NULL) OR ("cancellation_reason" = ANY (ARRAY['Schedule'::"text", 'Price'::"text", 'Distance'::"text", 'Competitor'::"text", 'Quit Sport'::"text", 'Other'::"text"])))),
    CONSTRAINT "memberships_competitor_name_check" CHECK ((("competitor_name" IS NULL) OR ("char_length"("competitor_name") <= 120))),
    CONSTRAINT "memberships_plan_type_check" CHECK (("plan_type" = ANY (ARRAY['eft'::"text", 'otc'::"text"]))),
    CONSTRAINT "memberships_sessions_per_week_check" CHECK (("sessions_per_week" > 0)),
    CONSTRAINT "memberships_sessions_remaining_check" CHECK (("sessions_remaining" >= 0)),
    CONSTRAINT "memberships_sessions_total_check" CHECK (("sessions_total" > 0)),
    CONSTRAINT "memberships_status_check" CHECK (("status" = ANY (ARRAY['active'::"text", 'paused'::"text", 'cancelled'::"text", 'payment_overdue'::"text", 'pending_enrollment'::"text"]))),
    CONSTRAINT "memberships_weekly_sessions_used_check" CHECK (("weekly_sessions_used" >= 0)),
    CONSTRAINT "sessions_remaining_lte_total" CHECK ((("sessions_remaining" IS NULL) OR ("sessions_total" IS NULL) OR ("sessions_remaining" <= "sessions_total")))
);


ALTER TABLE "public"."memberships" OWNER TO "postgres";


COMMENT ON COLUMN "public"."memberships"."payment_failed_at" IS 'Timestamp of the most recent Stripe invoice payment failure. NULL when no failure is outstanding.';



COMMENT ON COLUMN "public"."memberships"."payment_failure_count" IS 'Number of consecutive Stripe invoice failures. Reset to 0 on payment_succeeded.';



COMMENT ON COLUMN "public"."memberships"."payment_pause_scheduled_at" IS 'When set, the enforce-payment-pause cron will pause this membership at or after this timestamp. Cleared when paused or payment recovers.';



COMMENT ON COLUMN "public"."memberships"."payment_paused_reason" IS 'NULL = not paused. ''voluntary'' = parent-requested pause. ''payment_overdue'' = auto-paused due to failed payments.';



COMMENT ON COLUMN "public"."memberships"."expires_at" IS 'For OTC / session-pack memberships: the date after which unused sessions are forfeited. NULL for EFT (recurring) plans.';



CREATE TABLE IF NOT EXISTS "public"."notification_log" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "kid_id" "uuid",
    "user_id" "uuid",
    "event_type" "text" NOT NULL,
    "period_key" "text" NOT NULL,
    "sent_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."notification_log" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."owner_notifications" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "kind" "text" NOT NULL,
    "title" "text" NOT NULL,
    "body" "text" NOT NULL,
    "cta_label" "text",
    "cta_href" "text",
    "severity" "text" DEFAULT 'info'::"text" NOT NULL,
    "dismissed" boolean DEFAULT false NOT NULL,
    "dismissed_at" timestamp with time zone,
    "dismissed_by" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone,
    CONSTRAINT "owner_notifications_kind_check" CHECK (("kind" = ANY (ARRAY['revenue_decline'::"text", 'at_risk_spike'::"text", 'eval_reminder'::"text", 'anniversary'::"text"]))),
    CONSTRAINT "owner_notifications_severity_check" CHECK (("severity" = ANY (ARRAY['info'::"text", 'warning'::"text", 'critical'::"text"])))
);


ALTER TABLE "public"."owner_notifications" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."payment_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "family_id" "uuid" NOT NULL,
    "membership_id" "uuid",
    "amount_cents" integer NOT NULL,
    "status" "text" NOT NULL,
    "payment_method" "text" NOT NULL,
    "stripe_payment_intent_id" "text",
    "error_code" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "stripe_invoice_id" "text",
    "waived_at" timestamp with time zone,
    "waived_by" "text",
    CONSTRAINT "payment_events_amount_cents_check" CHECK (("amount_cents" >= 0)),
    CONSTRAINT "payment_events_payment_method_check" CHECK (("payment_method" = ANY (ARRAY['eft'::"text", 'card'::"text", 'cash'::"text"]))),
    CONSTRAINT "payment_events_status_check" CHECK (("status" = ANY (ARRAY['paid'::"text", 'failed'::"text", 'refunded'::"text", 'waived'::"text"])))
);


ALTER TABLE "public"."payment_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."personal_bests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "kid_id" "uuid" NOT NULL,
    "metric" "text" NOT NULL,
    "value" numeric NOT NULL,
    "swing_id" "uuid",
    "achieved_at" timestamp with time zone NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "personal_bests_metric_check" CHECK (("metric" = ANY (ARRAY['exit_velocity_mph'::"text", 'distance_ft'::"text", 'launch_angle_deg'::"text", 'pitch_speed_mph'::"text"])))
);


ALTER TABLE "public"."personal_bests" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."platform_init" (
    "id" integer DEFAULT 1 NOT NULL,
    "initialized_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "initialized_by_user_id" "uuid",
    CONSTRAINT "platform_init_id_check" CHECK (("id" = 1))
);


ALTER TABLE "public"."platform_init" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."points_ledger" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "kid_id" "uuid" NOT NULL,
    "delta" integer NOT NULL,
    "reason" "text" NOT NULL,
    "reference_type" "text",
    "reference_id" "uuid",
    "balance_after" integer NOT NULL,
    "note" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "points_ledger_balance_after_check" CHECK (("balance_after" >= 0)),
    CONSTRAINT "points_ledger_delta_nonzero" CHECK ((("delta" <> 0) OR ("reason" = 'booking_cancelled'::"text"))),
    CONSTRAINT "points_ledger_reason_check" CHECK (("reason" = ANY (ARRAY['session_attended'::"text", 'weekly_visit_bonus'::"text", 'assignment_completed'::"text", 'pr_hit'::"text", 'redemption'::"text", 'manual_adjustment'::"text", 'achievement_bonus'::"text", 'booking_cancelled'::"text", 'bring_a_friend'::"text"]))),
    CONSTRAINT "points_ledger_reference_type_check" CHECK ((("reference_type" IS NULL) OR ("reference_type" = ANY (ARRAY['booking'::"text", 'order'::"text", 'assignment'::"text", 'swing'::"text", 'manual'::"text", 'achievement'::"text"]))))
);


ALTER TABLE "public"."points_ledger" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."private_lesson_notes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "kid_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "booking_id" "uuid" NOT NULL,
    "recorded_by" "uuid" NOT NULL,
    "recorded_on" "date" NOT NULL,
    "lesson_number" integer NOT NULL,
    "body" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "private_lesson_notes_body_check" CHECK ((("length"(TRIM(BOTH FROM "body")) >= 1) AND ("length"(TRIM(BOTH FROM "body")) <= 10000))),
    CONSTRAINT "private_lesson_notes_lesson_number_check" CHECK (("lesson_number" > 0))
);


ALTER TABLE "public"."private_lesson_notes" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."products" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "description" "text",
    "category" "text" NOT NULL,
    "image_url" "text",
    "points_cost" integer,
    "dollar_price_cents" integer,
    "is_redeemable" boolean DEFAULT false NOT NULL,
    "is_purchasable" boolean DEFAULT false NOT NULL,
    "inventory_count" integer,
    "is_active" boolean DEFAULT true NOT NULL,
    "sort_order" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "products_category_check" CHECK (("category" = ANY (ARRAY['apparel'::"text", 'equipment'::"text", 'sessions'::"text", 'gear'::"text", 'experience'::"text"]))),
    CONSTRAINT "products_dollar_price_cents_check" CHECK ((("dollar_price_cents" IS NULL) OR ("dollar_price_cents" > 0))),
    CONSTRAINT "products_inventory_count_check" CHECK ((("inventory_count" IS NULL) OR ("inventory_count" >= 0))),
    CONSTRAINT "products_offers_a_path" CHECK (("is_redeemable" OR "is_purchasable")),
    CONSTRAINT "products_points_cost_check" CHECK ((("points_cost" IS NULL) OR ("points_cost" > 0))),
    CONSTRAINT "products_purchase_has_price" CHECK (((NOT "is_purchasable") OR ("dollar_price_cents" IS NOT NULL))),
    CONSTRAINT "products_redeem_has_cost" CHECK (((NOT "is_redeemable") OR ("points_cost" IS NOT NULL)))
);


ALTER TABLE "public"."products" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."promo_codes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "code" "text" NOT NULL,
    "stripe_coupon_id" "text",
    "stripe_promotion_code_id" "text",
    "discount_type" "text" NOT NULL,
    "discount_value" integer NOT NULL,
    "max_redemptions" integer,
    "redemptions_used" integer DEFAULT 0 NOT NULL,
    "applicable_plan_names" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "expires_at" timestamp with time zone,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "promo_codes_discount_type_check" CHECK (("discount_type" = ANY (ARRAY['percent'::"text", 'fixed'::"text"]))),
    CONSTRAINT "promo_codes_discount_value_check" CHECK (("discount_value" > 0)),
    CONSTRAINT "promo_codes_max_redemptions_check" CHECK ((("max_redemptions" IS NULL) OR ("max_redemptions" > 0))),
    CONSTRAINT "promo_codes_redemptions_used_check" CHECK (("redemptions_used" >= 0))
);


ALTER TABLE "public"."promo_codes" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."retention_coverage" (
    "tenant_id" "uuid" NOT NULL,
    "started_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL
);


ALTER TABLE "public"."retention_coverage" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."retention_membership_history" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "membership_id" "uuid" NOT NULL,
    "kid_id" "uuid" NOT NULL,
    "effective_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    "recorded_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    "source" "text" NOT NULL,
    "state" "jsonb" NOT NULL,
    "actor_id" "uuid" DEFAULT "auth"."uid"()
);


ALTER TABLE "public"."retention_membership_history" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."retention_policies" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "policy" "jsonb" NOT NULL,
    "recorded_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    CONSTRAINT "retention_policies_check" CHECK (((("policy" ->> 'effectiveFrom'::"text"))::timestamp with time zone >= "recorded_at")),
    CONSTRAINT "retention_policies_policy_check" CHECK (("policy" ?& ARRAY['approvalReference'::"text", 'version'::"text", 'effectiveFrom'::"text"])),
    CONSTRAINT "retention_policies_policy_check1" CHECK (("length"(TRIM(BOTH FROM ("policy" ->> 'approvalReference'::"text"))) > 0)),
    CONSTRAINT "retention_policies_policy_check2" CHECK (("length"(TRIM(BOTH FROM ("policy" ->> 'version'::"text"))) > 0))
);


ALTER TABLE "public"."retention_policies" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."retention_reporting_locations" (
    "id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "timezone" "text" NOT NULL,
    "recorded_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL
);


ALTER TABLE "public"."retention_reporting_locations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."retention_segment_history" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "kid_id" "uuid" NOT NULL,
    "location_id" "uuid",
    "effective_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    "recorded_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    "source" "text" NOT NULL,
    "state" "jsonb" NOT NULL,
    "actor_id" "uuid" DEFAULT "auth"."uid"()
);


ALTER TABLE "public"."retention_segment_history" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."scheduled_charges" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "family_id" "uuid" NOT NULL,
    "membership_id" "uuid" NOT NULL,
    "amount_cents" integer NOT NULL,
    "charge_date" "date" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "stripe_payment_intent_id" "text",
    "failure_reason" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "scheduled_charges_amount_cents_check" CHECK (("amount_cents" > 0)),
    CONSTRAINT "scheduled_charges_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'paid'::"text", 'failed'::"text"])))
);


ALTER TABLE "public"."scheduled_charges" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."scheduling_capacity_history" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "actor_id" "uuid" NOT NULL,
    "changed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "previous_lesson_capacity" integer,
    "previous_rental_capacity" integer,
    "lesson_capacity" integer NOT NULL,
    "rental_capacity" integer NOT NULL
);


ALTER TABLE "public"."scheduling_capacity_history" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."scheduling_capacity_overrides" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "category" "text" NOT NULL,
    "starts_at" timestamp with time zone NOT NULL,
    "ends_at" timestamp with time zone NOT NULL,
    "capacity" integer NOT NULL,
    "reason" "text" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "updated_by" "uuid" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "scheduling_capacity_overrides_capacity_check" CHECK (("capacity" > 0)),
    CONSTRAINT "scheduling_capacity_overrides_category_check" CHECK (("category" = ANY (ARRAY['lesson'::"text", 'rental'::"text"]))),
    CONSTRAINT "scheduling_capacity_overrides_check" CHECK (("ends_at" > "starts_at")),
    CONSTRAINT "scheduling_capacity_overrides_ends_at_check" CHECK ("isfinite"("ends_at")),
    CONSTRAINT "scheduling_capacity_overrides_reason_check" CHECK (("length"(TRIM(BOTH FROM "reason")) > 0)),
    CONSTRAINT "scheduling_capacity_overrides_starts_at_check" CHECK ("isfinite"("starts_at"))
);


ALTER TABLE "public"."scheduling_capacity_overrides" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."scheduling_location_rules" (
    "location_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "lesson_capacity" integer,
    "rental_capacity" integer,
    "capacity_source" "text" DEFAULT 'pending'::"text" NOT NULL,
    "approved_by" "uuid",
    "approved_at" timestamp with time zone,
    "instructor_corrections_approved" boolean DEFAULT false NOT NULL,
    "correction_roles" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    CONSTRAINT "scheduling_location_rules_capacity_source_check" CHECK (("capacity_source" = ANY (ARRAY['pending'::"text", 'manual'::"text", 'availability'::"text"]))),
    CONSTRAINT "scheduling_location_rules_check" CHECK ((("approved_by" IS NULL) = ("approved_at" IS NULL))),
    CONSTRAINT "scheduling_location_rules_correction_roles_check" CHECK (("correction_roles" <@ ARRAY['owner'::"text", 'admin'::"text", 'super_admin'::"text", 'coach'::"text"])),
    CONSTRAINT "scheduling_location_rules_lesson_capacity_check" CHECK (("lesson_capacity" > 0)),
    CONSTRAINT "scheduling_location_rules_rental_capacity_check" CHECK (("rental_capacity" > 0))
);


ALTER TABLE "public"."scheduling_location_rules" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."scheduling_override_history" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "override_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "category" "text" NOT NULL,
    "starts_at" timestamp with time zone NOT NULL,
    "ends_at" timestamp with time zone NOT NULL,
    "previous_capacity" integer,
    "new_capacity" integer,
    "actor_id" "uuid" NOT NULL,
    "changed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "reason" "text" NOT NULL
);


ALTER TABLE "public"."scheduling_override_history" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."scheduling_resource_history" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "resource_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "previous_purpose" "text",
    "purpose" "text" NOT NULL,
    "previous_active" boolean,
    "is_active" boolean NOT NULL,
    "actor_id" "uuid" NOT NULL,
    "changed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "reason" "text" NOT NULL
);


ALTER TABLE "public"."scheduling_resource_history" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."scheduling_resources" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "cage_number" "text" NOT NULL,
    "purpose" "text" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    CONSTRAINT "scheduling_resources_purpose_check" CHECK (("purpose" = ANY (ARRAY['instruction'::"text", 'rental'::"text", 'both'::"text"])))
);


ALTER TABLE "public"."scheduling_resources" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."self_reported_games" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "kid_id" "uuid" NOT NULL,
    "reported_by" "uuid",
    "game_date" "date" NOT NULL,
    "opponent" "text",
    "result" "text",
    "at_bats" integer,
    "hits" integer,
    "home_runs" integer,
    "rbi" integer,
    "avg_exit_velo" numeric(5,1),
    "peak_exit_velo" numeric(5,1),
    "notes" "text",
    "source" "text" DEFAULT 'owner'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "recorded_by" "uuid",
    "singles" integer DEFAULT 0 NOT NULL,
    "doubles" integer DEFAULT 0 NOT NULL,
    "triples" integer DEFAULT 0 NOT NULL,
    "strikeouts" integer DEFAULT 0 NOT NULL,
    "walks" integer DEFAULT 0 NOT NULL,
    "rbis" integer DEFAULT 0 NOT NULL,
    CONSTRAINT "self_reported_games_at_bats_check" CHECK (("at_bats" >= 0)),
    CONSTRAINT "self_reported_games_hits_check" CHECK (("hits" >= 0)),
    CONSTRAINT "self_reported_games_home_runs_check" CHECK (("home_runs" >= 0)),
    CONSTRAINT "self_reported_games_rbi_check" CHECK (("rbi" >= 0)),
    CONSTRAINT "self_reported_games_result_check" CHECK (("result" = ANY (ARRAY['win'::"text", 'loss'::"text", 'tie'::"text", 'scrimmage'::"text"]))),
    CONSTRAINT "self_reported_games_source_check" CHECK (("source" = ANY (ARRAY['owner'::"text", 'coach'::"text", 'parent'::"text", 'player'::"text"])))
);


ALTER TABLE "public"."self_reported_games" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."session_types" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "type_category" "text" NOT NULL,
    "duration_minutes" integer NOT NULL,
    "base_price_cents" integer DEFAULT 0 NOT NULL,
    "description" "text",
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "capacity" integer DEFAULT 1 NOT NULL,
    CONSTRAINT "session_types_base_price_cents_check" CHECK (("base_price_cents" >= 0)),
    CONSTRAINT "session_types_capacity_check" CHECK (("capacity" >= 1)),
    CONSTRAINT "session_types_duration_minutes_check" CHECK (("duration_minutes" > 0)),
    CONSTRAINT "session_types_type_category_check" CHECK (("type_category" = ANY (ARRAY['private'::"text", 'group'::"text", 'cage'::"text"])))
);


ALTER TABLE "public"."session_types" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."sessions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "kid_id" "uuid" NOT NULL,
    "capture_source" "text" NOT NULL,
    "capture_session_id" "text",
    "facility_id" "text",
    "started_at" timestamp with time zone NOT NULL,
    "ended_at" timestamp with time zone,
    "swing_count" integer DEFAULT 0 NOT NULL,
    "best_exit_velocity_mph" numeric(5,1),
    "avg_exit_velocity_mph" numeric(5,1),
    "max_distance_ft" integer,
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "booking_id" "uuid",
    "coach_id" "uuid",
    CONSTRAINT "sessions_capture_source_check" CHECK (("capture_source" = ANY (ARRAY['hittrax'::"text", 'rapsodo'::"text", 'manual'::"text", 'none'::"text"]))),
    CONSTRAINT "sessions_swing_count_check" CHECK (("swing_count" >= 0)),
    CONSTRAINT "sessions_time_order" CHECK ((("ended_at" IS NULL) OR ("ended_at" >= "started_at")))
);


ALTER TABLE "public"."sessions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."staff_enrollment_requests" (
    "id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "staff_user_id" "uuid",
    "payload_hash" "text" NOT NULL,
    "parent_user_id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "intent" "jsonb",
    "billing_intent" "jsonb",
    "completed" boolean DEFAULT false NOT NULL,
    "operation_lock" "uuid",
    "locked_until" timestamp with time zone
);


ALTER TABLE "public"."staff_enrollment_requests" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."staff_locations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."staff_locations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."super_admins" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "email" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."super_admins" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."swings" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "kid_id" "uuid" NOT NULL,
    "session_id" "uuid",
    "capture_source" "text" NOT NULL,
    "capture_event_id" "text" NOT NULL,
    "occurred_at" timestamp with time zone NOT NULL,
    "exit_velocity_mph" numeric(5,1),
    "launch_angle_deg" numeric(5,1),
    "distance_ft" integer,
    "contact_quality" "text",
    "result" "text",
    "pitch_speed_mph" numeric(5,1),
    "spray_angle_deg" numeric(5,1),
    "is_personal_best" boolean DEFAULT false NOT NULL,
    "raw" "jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "swings_capture_event_id_present" CHECK (("length"("capture_event_id") > 0)),
    CONSTRAINT "swings_capture_source_check" CHECK (("capture_source" = ANY (ARRAY['hittrax'::"text", 'rapsodo'::"text", 'manual'::"text"]))),
    CONSTRAINT "swings_distance_ft_check" CHECK ((("distance_ft" IS NULL) OR ("distance_ft" >= 0))),
    CONSTRAINT "swings_exit_velocity_mph_check" CHECK ((("exit_velocity_mph" IS NULL) OR ("exit_velocity_mph" >= (0)::numeric))),
    CONSTRAINT "swings_pitch_speed_mph_check" CHECK ((("pitch_speed_mph" IS NULL) OR ("pitch_speed_mph" >= (0)::numeric)))
);


ALTER TABLE "public"."swings" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."tenant_config" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "allow_cross_location_booking" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "booking_cancel_window_hours" integer DEFAULT 24 NOT NULL,
    "booking_cancel_fee_cents" integer DEFAULT 0 NOT NULL,
    "membership_cancel_notice_days" integer DEFAULT 30 NOT NULL,
    "notification_config" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL
);


ALTER TABLE "public"."tenant_config" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."tenant_settings" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "key" "text" NOT NULL,
    "value" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."tenant_settings" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."tenants" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "slug" "text" NOT NULL,
    "brand_colors" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "brand_logo_url" "text",
    "stripe_account_id" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "royalty_config" "jsonb" DEFAULT '{"rate": 0.025, "model": "per_transaction"}'::"jsonb" NOT NULL,
    "contact_email" "text",
    "staff_access_config" "jsonb" DEFAULT '{}'::"jsonb"
);


ALTER TABLE "public"."tenants" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."training_assets" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "uploaded_by" "uuid" NOT NULL,
    "filename" "text" NOT NULL,
    "mime" "text" NOT NULL,
    "size" bigint NOT NULL,
    "path" "text" NOT NULL,
    "checksum" "text",
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "provider" "text" DEFAULT 'storage'::"text" NOT NULL,
    "mux_upload_id" "text",
    "mux_asset_id" "text",
    "mux_playback_id" "text",
    CONSTRAINT "training_assets_provider_check" CHECK (("provider" = ANY (ARRAY['storage'::"text", 'mux'::"text"]))),
    CONSTRAINT "training_assets_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'ready'::"text"])))
);


ALTER TABLE "public"."training_assets" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."training_assignments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "course_id" "uuid" NOT NULL,
    "version" integer NOT NULL,
    "user_id" "uuid" NOT NULL,
    "assigned_by" "uuid" NOT NULL,
    "due_at" timestamp with time zone,
    "completed_at" timestamp with time zone,
    "acknowledged_at" timestamp with time zone,
    "acknowledged_name" "text",
    "source" "text" DEFAULT 'app'::"text" NOT NULL,
    "path_id" "uuid",
    "prerequisite_ids" "uuid"[] DEFAULT '{}'::"uuid"[] NOT NULL,
    "cycle" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."training_assignments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."training_attempts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "assignment_id" "uuid" NOT NULL,
    "score" integer NOT NULL,
    "passed" boolean NOT NULL,
    "answers" "jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "training_attempts_score_check" CHECK ((("score" >= 0) AND ("score" <= 100)))
);


ALTER TABLE "public"."training_attempts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."training_audit" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "actor_id" "uuid" NOT NULL,
    "action" "text" NOT NULL,
    "entity_id" "uuid",
    "detail" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."training_audit" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."training_courses" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "draft" "jsonb" NOT NULL,
    "published_version" integer,
    "archived" boolean DEFAULT false NOT NULL,
    "editors" "uuid"[] DEFAULT '{}'::"uuid"[] NOT NULL,
    "created_by" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "import_batch_id" "uuid",
    "source_id" "text",
    "position" integer
);


ALTER TABLE "public"."training_courses" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."training_history" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "batch_id" "uuid" NOT NULL,
    "source_id" "text" NOT NULL,
    "record" "jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."training_history" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."training_import_batches" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "source" "text" NOT NULL,
    "checksum" "text" NOT NULL,
    "manifest" "jsonb" NOT NULL,
    "status" "text" DEFAULT 'staged'::"text" NOT NULL,
    "created_by" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "imported_at" timestamp with time zone,
    "rolled_back_at" timestamp with time zone,
    CONSTRAINT "training_import_batches_status_check" CHECK (("status" = ANY (ARRAY['staged'::"text", 'imported'::"text", 'rolled_back'::"text"])))
);


ALTER TABLE "public"."training_import_batches" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."training_paths" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "title" "text" NOT NULL,
    "description" "text" DEFAULT ''::"text" NOT NULL,
    "course_ids" "uuid"[] NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."training_paths" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."training_progress" (
    "assignment_id" "uuid" NOT NULL,
    "lesson_id" "text" NOT NULL,
    "completed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "signed_off_by" "uuid"
);


ALTER TABLE "public"."training_progress" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."training_revisions" (
    "course_id" "uuid" NOT NULL,
    "version" integer NOT NULL,
    "content" "jsonb" NOT NULL,
    "published_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "published_by" "uuid" NOT NULL,
    CONSTRAINT "training_revisions_version_check" CHECK (("version" > 0))
);


ALTER TABLE "public"."training_revisions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."training_rules" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "title" "text" NOT NULL,
    "audience" "text" NOT NULL,
    "course_id" "uuid",
    "path_id" "uuid",
    "due_days" integer DEFAULT 7 NOT NULL,
    "repeat_days" integer,
    "enabled" boolean DEFAULT true NOT NULL,
    "starts_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "training_rules_audience_check" CHECK (("audience" = ANY (ARRAY['owner'::"text", 'admin'::"text", 'coach'::"text", 'staff'::"text"]))),
    CONSTRAINT "training_rules_check" CHECK ((("course_id" IS NULL) <> ("path_id" IS NULL))),
    CONSTRAINT "training_rules_due_days_check" CHECK ((("due_days" >= 1) AND ("due_days" <= 365))),
    CONSTRAINT "training_rules_repeat_days_check" CHECK ((("repeat_days" >= 1) AND ("repeat_days" <= 730)))
);


ALTER TABLE "public"."training_rules" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."training_video_views" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "training_video_id" "uuid" NOT NULL,
    "kid_id" "uuid" NOT NULL,
    "viewed_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."training_video_views" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."training_videos" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "mux_playback_id" "text" NOT NULL,
    "title" "text" NOT NULL,
    "description" "text",
    "category" "text" NOT NULL,
    "level" "text" DEFAULT 'beginner'::"text" NOT NULL,
    "coach_name" "text",
    "duration_sec" integer,
    "view_count" integer DEFAULT 0 NOT NULL,
    "featured" boolean DEFAULT false NOT NULL,
    "published_at" timestamp with time zone,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "training_videos_category_check" CHECK (("category" = ANY (ARRAY['hitting'::"text", 'mental'::"text", 'situational'::"text", 'fielding'::"text"]))),
    CONSTRAINT "training_videos_duration_sec_check" CHECK ((("duration_sec" IS NULL) OR ("duration_sec" >= 0))),
    CONSTRAINT "training_videos_level_check" CHECK (("level" = ANY (ARRAY['beginner'::"text", 'intermediate'::"text", 'advanced'::"text"]))),
    CONSTRAINT "training_videos_view_count_check" CHECK (("view_count" >= 0))
);


ALTER TABLE "public"."training_videos" OWNER TO "postgres";


COMMENT ON TABLE "public"."training_videos" IS 'HQ-curated training video catalog (v0.7 task #121). One row per Mux asset.';



CREATE TABLE IF NOT EXISTS "public"."videos" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "uploaded_by_user_id" "uuid" NOT NULL,
    "mux_asset_id" "text" NOT NULL,
    "mux_playback_id" "text",
    "duration_seconds" integer,
    "status" "text" DEFAULT 'uploading'::"text" NOT NULL,
    "title" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "purpose" "text" DEFAULT 'coach_message'::"text" NOT NULL,
    CONSTRAINT "videos_duration_nonneg" CHECK ((("duration_seconds" IS NULL) OR ("duration_seconds" >= 0))),
    CONSTRAINT "videos_purpose_check" CHECK (("purpose" = ANY (ARRAY['coach_message'::"text", 'drill'::"text", 'parent_to_coach'::"text", 'training'::"text"]))),
    CONSTRAINT "videos_status_check" CHECK (("status" = ANY (ARRAY['uploading'::"text", 'processing'::"text", 'ready'::"text", 'errored'::"text"])))
);


ALTER TABLE "public"."videos" OWNER TO "postgres";


COMMENT ON COLUMN "public"."videos"."purpose" IS 'What this video was uploaded for. coach_message | drill | parent_to_coach | training. Set by mux-create-upload from the client''s purpose param; training is admin-only (v0.7 task #121).';



CREATE TABLE IF NOT EXISTS "public"."waivers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "version" integer NOT NULL,
    "body_text" "text" NOT NULL,
    "effective_date" "date" DEFAULT CURRENT_DATE NOT NULL,
    "is_active" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "waivers_version_check" CHECK (("version" > 0))
);


ALTER TABLE "public"."waivers" OWNER TO "postgres";


ALTER TABLE ONLY "auth"."refresh_tokens" ALTER COLUMN "id" SET DEFAULT "nextval"('"auth"."refresh_tokens_id_seq"'::"regclass");



ALTER TABLE ONLY "auth"."mfa_amr_claims"
    ADD CONSTRAINT "amr_id_pk" PRIMARY KEY ("id");



ALTER TABLE ONLY "auth"."audit_log_entries"
    ADD CONSTRAINT "audit_log_entries_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "auth"."custom_oauth_providers"
    ADD CONSTRAINT "custom_oauth_providers_identifier_key" UNIQUE ("identifier");



ALTER TABLE ONLY "auth"."custom_oauth_providers"
    ADD CONSTRAINT "custom_oauth_providers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "auth"."flow_state"
    ADD CONSTRAINT "flow_state_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "auth"."identities"
    ADD CONSTRAINT "identities_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "auth"."identities"
    ADD CONSTRAINT "identities_provider_id_provider_unique" UNIQUE ("provider_id", "provider");



ALTER TABLE ONLY "auth"."instances"
    ADD CONSTRAINT "instances_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "auth"."mfa_amr_claims"
    ADD CONSTRAINT "mfa_amr_claims_session_id_authentication_method_pkey" UNIQUE ("session_id", "authentication_method");



ALTER TABLE ONLY "auth"."mfa_challenges"
    ADD CONSTRAINT "mfa_challenges_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "auth"."mfa_factors"
    ADD CONSTRAINT "mfa_factors_last_challenged_at_key" UNIQUE ("last_challenged_at");



ALTER TABLE ONLY "auth"."mfa_factors"
    ADD CONSTRAINT "mfa_factors_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "auth"."mfa_recovery_code_sets"
    ADD CONSTRAINT "mfa_recovery_code_sets_mfa_factor_id_key" UNIQUE ("mfa_factor_id");



ALTER TABLE ONLY "auth"."mfa_recovery_code_sets"
    ADD CONSTRAINT "mfa_recovery_code_sets_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "auth"."mfa_recovery_code_sets"
    ADD CONSTRAINT "mfa_recovery_code_sets_user_id_key" UNIQUE ("user_id");



ALTER TABLE ONLY "auth"."mfa_recovery_codes"
    ADD CONSTRAINT "mfa_recovery_codes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "auth"."oauth_authorizations"
    ADD CONSTRAINT "oauth_authorizations_authorization_code_key" UNIQUE ("authorization_code");



ALTER TABLE ONLY "auth"."oauth_authorizations"
    ADD CONSTRAINT "oauth_authorizations_authorization_id_key" UNIQUE ("authorization_id");



ALTER TABLE ONLY "auth"."oauth_authorizations"
    ADD CONSTRAINT "oauth_authorizations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "auth"."oauth_client_states"
    ADD CONSTRAINT "oauth_client_states_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "auth"."oauth_clients"
    ADD CONSTRAINT "oauth_clients_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "auth"."oauth_consents"
    ADD CONSTRAINT "oauth_consents_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "auth"."oauth_consents"
    ADD CONSTRAINT "oauth_consents_user_client_unique" UNIQUE ("user_id", "client_id");



ALTER TABLE ONLY "auth"."one_time_tokens"
    ADD CONSTRAINT "one_time_tokens_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "auth"."refresh_tokens"
    ADD CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "auth"."refresh_tokens"
    ADD CONSTRAINT "refresh_tokens_token_unique" UNIQUE ("token");



ALTER TABLE ONLY "auth"."saml_providers"
    ADD CONSTRAINT "saml_providers_entity_id_key" UNIQUE ("entity_id");



ALTER TABLE ONLY "auth"."saml_providers"
    ADD CONSTRAINT "saml_providers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "auth"."saml_relay_states"
    ADD CONSTRAINT "saml_relay_states_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "auth"."schema_migrations"
    ADD CONSTRAINT "schema_migrations_pkey" PRIMARY KEY ("version");



ALTER TABLE ONLY "auth"."scim_tokens"
    ADD CONSTRAINT "scim_tokens_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "auth"."scim_users"
    ADD CONSTRAINT "scim_users_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "auth"."sessions"
    ADD CONSTRAINT "sessions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "auth"."sso_domains"
    ADD CONSTRAINT "sso_domains_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "auth"."sso_providers"
    ADD CONSTRAINT "sso_providers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "auth"."users"
    ADD CONSTRAINT "users_phone_key" UNIQUE ("phone");



ALTER TABLE ONLY "auth"."users"
    ADD CONSTRAINT "users_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "auth"."webauthn_challenges"
    ADD CONSTRAINT "webauthn_challenges_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "auth"."webauthn_credentials"
    ADD CONSTRAINT "webauthn_credentials_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."achievements"
    ADD CONSTRAINT "achievements_key_key" UNIQUE ("key");



ALTER TABLE ONLY "public"."achievements"
    ADD CONSTRAINT "achievements_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."agent_auth_codes"
    ADD CONSTRAINT "agent_auth_codes_pkey" PRIMARY KEY ("code_hash");



ALTER TABLE ONLY "public"."agent_clients"
    ADD CONSTRAINT "agent_clients_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."agent_grants"
    ADD CONSTRAINT "agent_grants_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."agent_operations"
    ADD CONSTRAINT "agent_operations_actor_user_id_idempotency_key_key" UNIQUE ("actor_user_id", "idempotency_key");



ALTER TABLE ONLY "public"."agent_operations"
    ADD CONSTRAINT "agent_operations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."agent_tokens"
    ADD CONSTRAINT "agent_tokens_pkey" PRIMARY KEY ("token_hash");



ALTER TABLE ONLY "public"."assignments"
    ADD CONSTRAINT "assignments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."assistant_interactions"
    ADD CONSTRAINT "assistant_interactions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."assistant_knowledge"
    ADD CONSTRAINT "assistant_knowledge_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."booking_creation_requests"
    ADD CONSTRAINT "booking_creation_requests_pkey" PRIMARY KEY ("tenant_id", "actor_id", "request_id");



ALTER TABLE ONLY "public"."booking_friend_requests"
    ADD CONSTRAINT "booking_friend_requests_pkey" PRIMARY KEY ("tenant_id", "actor_id", "request_id");



ALTER TABLE ONLY "public"."booking_instructor_history"
    ADD CONSTRAINT "booking_instructor_history_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."booking_reminder_log"
    ADD CONSTRAINT "booking_reminder_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."booking_reminder_log"
    ADD CONSTRAINT "booking_reminder_log_uniq" UNIQUE ("booking_id", "reminder_type");



ALTER TABLE ONLY "public"."booking_series_occurrences"
    ADD CONSTRAINT "booking_series_occurrences_pkey" PRIMARY KEY ("booking_id");



ALTER TABLE ONLY "public"."booking_series_occurrences"
    ADD CONSTRAINT "booking_series_occurrences_series_id_occurrence_number_key" UNIQUE ("series_id", "occurrence_number");



ALTER TABLE ONLY "public"."booking_series"
    ADD CONSTRAINT "booking_series_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."booking_series"
    ADD CONSTRAINT "booking_series_tenant_id_created_by_request_id_key" UNIQUE ("tenant_id", "created_by", "request_id");



ALTER TABLE ONLY "public"."booking_waitlist"
    ADD CONSTRAINT "booking_waitlist_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."bookings"
    ADD CONSTRAINT "bookings_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."camp_draft_receipts"
    ADD CONSTRAINT "camp_draft_receipts_pkey" PRIMARY KEY ("tenant_id", "actor_id", "request_id");



ALTER TABLE ONLY "public"."camp_enrollments"
    ADD CONSTRAINT "camp_enrollments_confirmation_id_key" UNIQUE ("confirmation_id");



ALTER TABLE ONLY "public"."camp_enrollments"
    ADD CONSTRAINT "camp_enrollments_event_id_kid_id_key" UNIQUE ("event_id", "kid_id");



ALTER TABLE ONLY "public"."camp_enrollments"
    ADD CONSTRAINT "camp_enrollments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."camp_event_days"
    ADD CONSTRAINT "camp_event_days_event_id_day_number_key" UNIQUE ("event_id", "day_number");



ALTER TABLE ONLY "public"."camp_event_days"
    ADD CONSTRAINT "camp_event_days_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."camp_events"
    ADD CONSTRAINT "camp_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."camp_purchase_confirmations"
    ADD CONSTRAINT "camp_purchase_confirmations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."camp_purchase_confirmations"
    ADD CONSTRAINT "camp_purchase_confirmations_tenant_id_external_reference_key" UNIQUE ("tenant_id", "external_reference");



ALTER TABLE ONLY "public"."camp_roster_entries"
    ADD CONSTRAINT "camp_roster_entries_enrollment_id_day_id_key" UNIQUE ("enrollment_id", "day_id");



ALTER TABLE ONLY "public"."camp_roster_entries"
    ADD CONSTRAINT "camp_roster_entries_pkey" PRIMARY KEY ("booking_id");



ALTER TABLE ONLY "public"."coach_availability"
    ADD CONSTRAINT "coach_availability_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."coach_locations"
    ADD CONSTRAINT "coach_locations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."coach_locations"
    ADD CONSTRAINT "coach_locations_unique_pair" UNIQUE ("coach_id", "location_id");



ALTER TABLE ONLY "public"."coach_messages"
    ADD CONSTRAINT "coach_messages_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."coaches"
    ADD CONSTRAINT "coaches_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."coaches"
    ADD CONSTRAINT "coaches_user_id_key" UNIQUE ("user_id");



ALTER TABLE ONLY "public"."coaching_audit"
    ADD CONSTRAINT "coaching_audit_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."coaching_measurements"
    ADD CONSTRAINT "coaching_measurements_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."coaching_measurements"
    ADD CONSTRAINT "coaching_measurements_replaces_id_key" UNIQUE ("replaces_id");



ALTER TABLE ONLY "public"."coaching_write_receipts"
    ADD CONSTRAINT "coaching_write_receipts_pkey" PRIMARY KEY ("actor_id", "request_id");



ALTER TABLE ONLY "public"."crm_actions"
    ADD CONSTRAINT "crm_actions_pkey" PRIMARY KEY ("location_id", "key");



ALTER TABLE ONLY "public"."crm_activity"
    ADD CONSTRAINT "crm_activity_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."crm_channel_connection_leases"
    ADD CONSTRAINT "crm_channel_connection_leases_pkey" PRIMARY KEY ("location_id");



ALTER TABLE ONLY "public"."crm_channel_connections"
    ADD CONSTRAINT "crm_channel_connections_pkey" PRIMARY KEY ("location_id");



ALTER TABLE ONLY "public"."crm_channel_diagnostics"
    ADD CONSTRAINT "crm_channel_diagnostics_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."crm_contact_lists"
    ADD CONSTRAINT "crm_contact_lists_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."crm_contact_profiles"
    ADD CONSTRAINT "crm_contact_profiles_pkey" PRIMARY KEY ("location_id", "contact_id");



ALTER TABLE ONLY "public"."crm_evaluation_openings"
    ADD CONSTRAINT "crm_evaluation_openings_location_id_coach_id_starts_at_key" UNIQUE ("location_id", "coach_id", "starts_at");



ALTER TABLE ONLY "public"."crm_evaluation_openings"
    ADD CONSTRAINT "crm_evaluation_openings_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."crm_evaluation_services"
    ADD CONSTRAINT "crm_evaluation_services_pkey" PRIMARY KEY ("location_id", "session_type_id");



ALTER TABLE ONLY "public"."crm_google_mailboxes"
    ADD CONSTRAINT "crm_google_mailboxes_pkey" PRIMARY KEY ("location_id");



ALTER TABLE ONLY "public"."crm_google_oauth_states"
    ADD CONSTRAINT "crm_google_oauth_states_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."crm_google_send_attempts"
    ADD CONSTRAINT "crm_google_send_attempts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."crm_ingress_events"
    ADD CONSTRAINT "crm_ingress_events_pkey" PRIMARY KEY ("provider", "event_id");



ALTER TABLE ONLY "public"."crm_internal_tasks"
    ADD CONSTRAINT "crm_internal_tasks_location_id_kid_id_kind_key" UNIQUE ("location_id", "kid_id", "kind");



ALTER TABLE ONLY "public"."crm_internal_tasks"
    ADD CONSTRAINT "crm_internal_tasks_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."crm_lead_appointments"
    ADD CONSTRAINT "crm_lead_appointments_booking_id_key" UNIQUE ("booking_id");



ALTER TABLE ONLY "public"."crm_lead_appointments"
    ADD CONSTRAINT "crm_lead_appointments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."crm_lead_appointments"
    ADD CONSTRAINT "crm_lead_appointments_request_key_key" UNIQUE ("request_key");



ALTER TABLE ONLY "public"."crm_lead_appointments"
    ADD CONSTRAINT "crm_lead_appointments_token_hash_key" UNIQUE ("token_hash");



ALTER TABLE ONLY "public"."crm_lead_booking_limits"
    ADD CONSTRAINT "crm_lead_booking_limits_bucket_subject_hash_day_key" UNIQUE ("bucket", "subject_hash", "day");



ALTER TABLE ONLY "public"."crm_lead_booking_limits"
    ADD CONSTRAINT "crm_lead_booking_limits_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."crm_lead_calendars"
    ADD CONSTRAINT "crm_lead_calendars_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."crm_lead_calendars"
    ADD CONSTRAINT "crm_lead_calendars_slug_key" UNIQUE ("slug");



ALTER TABLE ONLY "public"."crm_lead_receipts"
    ADD CONSTRAINT "crm_lead_receipts_pkey" PRIMARY KEY ("appointment_id", "key");



ALTER TABLE ONLY "public"."crm_locations"
    ADD CONSTRAINT "crm_locations_account_sid_key" UNIQUE ("account_sid");



ALTER TABLE ONLY "public"."crm_locations"
    ADD CONSTRAINT "crm_locations_pkey" PRIMARY KEY ("location_id");



ALTER TABLE ONLY "public"."crm_messaging_actions"
    ADD CONSTRAINT "crm_messaging_actions_pkey" PRIMARY KEY ("location_id", "channel", "id");



ALTER TABLE ONLY "public"."crm_messaging_attempts"
    ADD CONSTRAINT "crm_messaging_attempts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."crm_messaging_channels"
    ADD CONSTRAINT "crm_messaging_channels_pkey" PRIMARY KEY ("location_id", "channel");



ALTER TABLE ONLY "public"."crm_messaging_receipts"
    ADD CONSTRAINT "crm_messaging_receipts_pkey" PRIMARY KEY ("location_id", "channel", "provider_id", "event_kind");



ALTER TABLE ONLY "public"."crm_messaging_test_recipients"
    ADD CONSTRAINT "crm_messaging_test_recipients_pkey" PRIMARY KEY ("location_id", "channel", "endpoint");



ALTER TABLE ONLY "public"."crm_operators"
    ADD CONSTRAINT "crm_operators_pkey" PRIMARY KEY ("user_id", "location_id");



ALTER TABLE ONLY "public"."crm_outbox"
    ADD CONSTRAINT "crm_outbox_location_id_logical_key_key" UNIQUE ("location_id", "logical_key");



ALTER TABLE ONLY "public"."crm_outbox"
    ADD CONSTRAINT "crm_outbox_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."crm_pilot_attempts"
    ADD CONSTRAINT "crm_pilot_attempts_outbox_id_key" UNIQUE ("outbox_id");



ALTER TABLE ONLY "public"."crm_pilot_attempts"
    ADD CONSTRAINT "crm_pilot_attempts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."crm_pilot_config"
    ADD CONSTRAINT "crm_pilot_config_pkey" PRIMARY KEY ("location_id");



ALTER TABLE ONLY "public"."crm_provider_events"
    ADD CONSTRAINT "crm_provider_events_pkey" PRIMARY KEY ("location_id", "event_key");



ALTER TABLE ONLY "public"."crm_reminder_intents"
    ADD CONSTRAINT "crm_reminder_intents_pkey" PRIMARY KEY ("booking_id");



ALTER TABLE ONLY "public"."crm_suite_records"
    ADD CONSTRAINT "crm_suite_records_location_id_kind_external_key_key" UNIQUE ("location_id", "kind", "external_key");



ALTER TABLE ONLY "public"."crm_suite_records"
    ADD CONSTRAINT "crm_suite_records_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."crm_threads"
    ADD CONSTRAINT "crm_threads_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."device_tokens"
    ADD CONSTRAINT "device_tokens_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."device_tokens"
    ADD CONSTRAINT "device_tokens_user_token_uniq" UNIQUE ("user_id", "expo_push_token");



ALTER TABLE ONLY "public"."families"
    ADD CONSTRAINT "families_parent_user_id_key" UNIQUE ("parent_user_id");



ALTER TABLE ONLY "public"."families"
    ADD CONSTRAINT "families_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."family_waivers"
    ADD CONSTRAINT "family_waivers_family_id_waiver_id_key" UNIQUE ("family_id", "waiver_id");



ALTER TABLE ONLY "public"."family_waivers"
    ADD CONSTRAINT "family_waivers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."hq_audit_log"
    ADD CONSTRAINT "hq_audit_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."hq_invites"
    ADD CONSTRAINT "hq_invites_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."hq_invites"
    ADD CONSTRAINT "hq_invites_token_hash_key" UNIQUE ("token_hash");



ALTER TABLE ONLY "public"."kid_achievements"
    ADD CONSTRAINT "kid_achievements_kid_achievement_unique" UNIQUE ("kid_id", "achievement_id");



ALTER TABLE ONLY "public"."kid_achievements"
    ADD CONSTRAINT "kid_achievements_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."kid_capture_links"
    ADD CONSTRAINT "kid_capture_links_kid_source_unique" UNIQUE ("kid_id", "capture_source");



ALTER TABLE ONLY "public"."kid_capture_links"
    ADD CONSTRAINT "kid_capture_links_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."kid_capture_links"
    ADD CONSTRAINT "kid_capture_links_third_party_user_id_unique" UNIQUE ("capture_source", "third_party_user_id");



ALTER TABLE ONLY "public"."kid_referral_tracking"
    ADD CONSTRAINT "kid_referral_tracking_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."kid_referral_tracking"
    ADD CONSTRAINT "kid_referral_tracking_tenant_id_kid_id_key" UNIQUE ("tenant_id", "kid_id");



ALTER TABLE ONLY "public"."kid_review_tracking"
    ADD CONSTRAINT "kid_review_tracking_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."kid_review_tracking"
    ADD CONSTRAINT "kid_review_tracking_tenant_id_kid_id_key" UNIQUE ("tenant_id", "kid_id");



ALTER TABLE ONLY "public"."kid_swing_favorites"
    ADD CONSTRAINT "kid_swing_favorites_parent_swing_unique" UNIQUE ("parent_user_id", "swing_id");



ALTER TABLE ONLY "public"."kid_swing_favorites"
    ADD CONSTRAINT "kid_swing_favorites_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."kids"
    ADD CONSTRAINT "kids_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."lesson_ratings"
    ADD CONSTRAINT "lesson_ratings_pkey" PRIMARY KEY ("booking_id");



ALTER TABLE ONLY "public"."locations"
    ADD CONSTRAINT "locations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."marketing_ad_account_links"
    ADD CONSTRAINT "marketing_ad_account_links_location_id_key" UNIQUE ("location_id");



ALTER TABLE ONLY "public"."marketing_ad_account_links"
    ADD CONSTRAINT "marketing_ad_account_links_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."marketing_report_snapshots"
    ADD CONSTRAINT "marketing_report_snapshots_pkey" PRIMARY KEY ("cache_key");



ALTER TABLE ONLY "public"."marketing_sync_control"
    ADD CONSTRAINT "marketing_sync_control_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."membership_admin_events"
    ADD CONSTRAINT "membership_admin_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."membership_billing_date_changes"
    ADD CONSTRAINT "membership_billing_date_changes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."membership_plans"
    ADD CONSTRAINT "membership_plans_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."membership_upgrade_requests"
    ADD CONSTRAINT "membership_upgrade_requests_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."memberships"
    ADD CONSTRAINT "memberships_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."memberships"
    ADD CONSTRAINT "memberships_staff_enrollment_request_id_key" UNIQUE ("staff_enrollment_request_id");



ALTER TABLE ONLY "public"."notification_log"
    ADD CONSTRAINT "notification_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."orders"
    ADD CONSTRAINT "orders_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."orders"
    ADD CONSTRAINT "orders_redemption_code_key" UNIQUE ("redemption_code");



ALTER TABLE ONLY "public"."owner_notifications"
    ADD CONSTRAINT "owner_notifications_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."payment_events"
    ADD CONSTRAINT "payment_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."personal_bests"
    ADD CONSTRAINT "personal_bests_kid_metric_unique" UNIQUE ("kid_id", "metric");



ALTER TABLE ONLY "public"."personal_bests"
    ADD CONSTRAINT "personal_bests_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."platform_init"
    ADD CONSTRAINT "platform_init_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."points_ledger"
    ADD CONSTRAINT "points_ledger_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."private_lesson_notes"
    ADD CONSTRAINT "private_lesson_notes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."products"
    ADD CONSTRAINT "products_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."promo_codes"
    ADD CONSTRAINT "promo_codes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."retention_coverage"
    ADD CONSTRAINT "retention_coverage_pkey" PRIMARY KEY ("tenant_id");



ALTER TABLE ONLY "public"."retention_membership_history"
    ADD CONSTRAINT "retention_membership_history_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."retention_policies"
    ADD CONSTRAINT "retention_policies_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."retention_reporting_locations"
    ADD CONSTRAINT "retention_reporting_locations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."retention_segment_history"
    ADD CONSTRAINT "retention_segment_history_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."scheduled_charges"
    ADD CONSTRAINT "scheduled_charges_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."scheduling_capacity_history"
    ADD CONSTRAINT "scheduling_capacity_history_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."scheduling_capacity_overrides"
    ADD CONSTRAINT "scheduling_capacity_overrides_location_id_category_starts_a_key" UNIQUE ("location_id", "category", "starts_at", "ends_at");



ALTER TABLE ONLY "public"."scheduling_capacity_overrides"
    ADD CONSTRAINT "scheduling_capacity_overrides_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."scheduling_location_rules"
    ADD CONSTRAINT "scheduling_location_rules_pkey" PRIMARY KEY ("location_id");



ALTER TABLE ONLY "public"."scheduling_override_history"
    ADD CONSTRAINT "scheduling_override_history_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."scheduling_resource_history"
    ADD CONSTRAINT "scheduling_resource_history_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."scheduling_resources"
    ADD CONSTRAINT "scheduling_resources_location_id_cage_number_key" UNIQUE ("location_id", "cage_number");



ALTER TABLE ONLY "public"."scheduling_resources"
    ADD CONSTRAINT "scheduling_resources_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."self_reported_games"
    ADD CONSTRAINT "self_reported_games_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."session_types"
    ADD CONSTRAINT "session_types_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."sessions"
    ADD CONSTRAINT "sessions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."staff_enrollment_requests"
    ADD CONSTRAINT "staff_enrollment_requests_parent_user_id_key" UNIQUE ("parent_user_id");



ALTER TABLE ONLY "public"."staff_enrollment_requests"
    ADD CONSTRAINT "staff_enrollment_requests_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."staff_locations"
    ADD CONSTRAINT "staff_locations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."staff_locations"
    ADD CONSTRAINT "staff_locations_unique_pair" UNIQUE ("user_id", "location_id");



ALTER TABLE ONLY "public"."super_admins"
    ADD CONSTRAINT "super_admins_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."super_admins"
    ADD CONSTRAINT "super_admins_user_id_key" UNIQUE ("user_id");



ALTER TABLE ONLY "public"."swings"
    ADD CONSTRAINT "swings_capture_event_unique" UNIQUE ("capture_source", "capture_event_id");



ALTER TABLE ONLY "public"."swings"
    ADD CONSTRAINT "swings_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."tenant_config"
    ADD CONSTRAINT "tenant_config_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."tenant_config"
    ADD CONSTRAINT "tenant_config_tenant_id_key" UNIQUE ("tenant_id");



ALTER TABLE ONLY "public"."tenant_settings"
    ADD CONSTRAINT "tenant_settings_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."tenant_settings"
    ADD CONSTRAINT "tenant_settings_tenant_key_unique" UNIQUE ("tenant_id", "key");



ALTER TABLE ONLY "public"."tenants"
    ADD CONSTRAINT "tenants_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."tenants"
    ADD CONSTRAINT "tenants_slug_key" UNIQUE ("slug");



ALTER TABLE ONLY "public"."training_assets"
    ADD CONSTRAINT "training_assets_path_key" UNIQUE ("path");



ALTER TABLE ONLY "public"."training_assets"
    ADD CONSTRAINT "training_assets_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."training_assignments"
    ADD CONSTRAINT "training_assignments_course_id_version_user_id_cycle_key" UNIQUE ("course_id", "version", "user_id", "cycle");



ALTER TABLE ONLY "public"."training_assignments"
    ADD CONSTRAINT "training_assignments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."training_attempts"
    ADD CONSTRAINT "training_attempts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."training_audit"
    ADD CONSTRAINT "training_audit_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."training_courses"
    ADD CONSTRAINT "training_courses_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."training_history"
    ADD CONSTRAINT "training_history_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."training_history"
    ADD CONSTRAINT "training_history_tenant_id_source_id_key" UNIQUE ("tenant_id", "source_id");



ALTER TABLE ONLY "public"."training_import_batches"
    ADD CONSTRAINT "training_import_batches_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."training_import_batches"
    ADD CONSTRAINT "training_import_batches_tenant_id_checksum_key" UNIQUE ("tenant_id", "checksum");



ALTER TABLE ONLY "public"."training_paths"
    ADD CONSTRAINT "training_paths_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."training_progress"
    ADD CONSTRAINT "training_progress_pkey" PRIMARY KEY ("assignment_id", "lesson_id");



ALTER TABLE ONLY "public"."training_revisions"
    ADD CONSTRAINT "training_revisions_pkey" PRIMARY KEY ("course_id", "version");



ALTER TABLE ONLY "public"."training_rules"
    ADD CONSTRAINT "training_rules_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."training_video_views"
    ADD CONSTRAINT "training_video_views_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."training_videos"
    ADD CONSTRAINT "training_videos_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."videos"
    ADD CONSTRAINT "videos_mux_asset_id_key" UNIQUE ("mux_asset_id");



ALTER TABLE ONLY "public"."videos"
    ADD CONSTRAINT "videos_mux_playback_id_key" UNIQUE ("mux_playback_id");



ALTER TABLE ONLY "public"."videos"
    ADD CONSTRAINT "videos_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."waivers"
    ADD CONSTRAINT "waivers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."waivers"
    ADD CONSTRAINT "waivers_tenant_id_version_key" UNIQUE ("tenant_id", "version");



CREATE INDEX "audit_logs_instance_id_idx" ON "auth"."audit_log_entries" USING "btree" ("instance_id");



CREATE UNIQUE INDEX "confirmation_token_idx" ON "auth"."users" USING "btree" ("confirmation_token") WHERE (("confirmation_token")::"text" !~ '^[0-9 ]*$'::"text");



CREATE INDEX "custom_oauth_providers_created_at_idx" ON "auth"."custom_oauth_providers" USING "btree" ("created_at");



CREATE INDEX "custom_oauth_providers_enabled_idx" ON "auth"."custom_oauth_providers" USING "btree" ("enabled");



CREATE INDEX "custom_oauth_providers_identifier_idx" ON "auth"."custom_oauth_providers" USING "btree" ("identifier");



CREATE INDEX "custom_oauth_providers_provider_type_idx" ON "auth"."custom_oauth_providers" USING "btree" ("provider_type");



CREATE UNIQUE INDEX "email_change_token_current_idx" ON "auth"."users" USING "btree" ("email_change_token_current") WHERE (("email_change_token_current")::"text" !~ '^[0-9 ]*$'::"text");



CREATE UNIQUE INDEX "email_change_token_new_idx" ON "auth"."users" USING "btree" ("email_change_token_new") WHERE (("email_change_token_new")::"text" !~ '^[0-9 ]*$'::"text");



CREATE INDEX "factor_id_created_at_idx" ON "auth"."mfa_factors" USING "btree" ("user_id", "created_at");



CREATE INDEX "flow_state_created_at_idx" ON "auth"."flow_state" USING "btree" ("created_at" DESC);



CREATE INDEX "identities_email_idx" ON "auth"."identities" USING "btree" ("email" "text_pattern_ops");



COMMENT ON INDEX "auth"."identities_email_idx" IS 'Auth: Ensures indexed queries on the email column';



CREATE INDEX "identities_user_id_idx" ON "auth"."identities" USING "btree" ("user_id");



CREATE INDEX "idx_auth_code" ON "auth"."flow_state" USING "btree" ("auth_code");



CREATE INDEX "idx_oauth_client_states_created_at" ON "auth"."oauth_client_states" USING "btree" ("created_at");



CREATE INDEX "idx_user_id_auth_method" ON "auth"."flow_state" USING "btree" ("user_id", "authentication_method");



CREATE INDEX "idx_users_created_at_desc" ON "auth"."users" USING "btree" ("created_at" DESC);



CREATE INDEX "idx_users_email" ON "auth"."users" USING "btree" ("email");



CREATE INDEX "idx_users_last_sign_in_at_desc" ON "auth"."users" USING "btree" ("last_sign_in_at" DESC);



CREATE INDEX "idx_users_name" ON "auth"."users" USING "btree" ((("raw_user_meta_data" ->> 'name'::"text"))) WHERE (("raw_user_meta_data" ->> 'name'::"text") IS NOT NULL);



CREATE INDEX "mfa_challenge_created_at_idx" ON "auth"."mfa_challenges" USING "btree" ("created_at" DESC);



CREATE UNIQUE INDEX "mfa_factors_user_friendly_name_unique" ON "auth"."mfa_factors" USING "btree" ("friendly_name", "user_id") WHERE (TRIM(BOTH FROM "friendly_name") <> ''::"text");



CREATE INDEX "mfa_factors_user_id_idx" ON "auth"."mfa_factors" USING "btree" ("user_id");



CREATE INDEX "mfa_recovery_codes_set_id_idx" ON "auth"."mfa_recovery_codes" USING "btree" ("mfa_recovery_code_set_id");



CREATE INDEX "oauth_auth_pending_exp_idx" ON "auth"."oauth_authorizations" USING "btree" ("expires_at") WHERE ("status" = 'pending'::"auth"."oauth_authorization_status");



CREATE INDEX "oauth_clients_deleted_at_idx" ON "auth"."oauth_clients" USING "btree" ("deleted_at");



CREATE INDEX "oauth_consents_active_client_idx" ON "auth"."oauth_consents" USING "btree" ("client_id") WHERE ("revoked_at" IS NULL);



CREATE INDEX "oauth_consents_active_user_client_idx" ON "auth"."oauth_consents" USING "btree" ("user_id", "client_id") WHERE ("revoked_at" IS NULL);



CREATE INDEX "oauth_consents_user_order_idx" ON "auth"."oauth_consents" USING "btree" ("user_id", "granted_at" DESC);



CREATE INDEX "one_time_tokens_link_token_hash_hash_idx" ON "auth"."one_time_tokens" USING "hash" ("link_token_hash");



CREATE INDEX "one_time_tokens_relates_to_hash_idx" ON "auth"."one_time_tokens" USING "hash" ("relates_to");



CREATE INDEX "one_time_tokens_token_hash_hash_idx" ON "auth"."one_time_tokens" USING "hash" ("token_hash");



CREATE UNIQUE INDEX "one_time_tokens_user_id_token_type_key" ON "auth"."one_time_tokens" USING "btree" ("user_id", "token_type");



CREATE UNIQUE INDEX "reauthentication_token_idx" ON "auth"."users" USING "btree" ("reauthentication_token") WHERE (("reauthentication_token")::"text" !~ '^[0-9 ]*$'::"text");



CREATE UNIQUE INDEX "recovery_token_idx" ON "auth"."users" USING "btree" ("recovery_token") WHERE (("recovery_token")::"text" !~ '^[0-9 ]*$'::"text");



CREATE INDEX "refresh_tokens_instance_id_idx" ON "auth"."refresh_tokens" USING "btree" ("instance_id");



CREATE INDEX "refresh_tokens_instance_id_user_id_idx" ON "auth"."refresh_tokens" USING "btree" ("instance_id", "user_id");



CREATE INDEX "refresh_tokens_parent_idx" ON "auth"."refresh_tokens" USING "btree" ("parent");



CREATE INDEX "refresh_tokens_session_id_revoked_idx" ON "auth"."refresh_tokens" USING "btree" ("session_id", "revoked");



CREATE INDEX "refresh_tokens_updated_at_idx" ON "auth"."refresh_tokens" USING "btree" ("updated_at" DESC);



CREATE INDEX "saml_providers_sso_provider_id_idx" ON "auth"."saml_providers" USING "btree" ("sso_provider_id");



CREATE INDEX "saml_relay_states_created_at_idx" ON "auth"."saml_relay_states" USING "btree" ("created_at" DESC);



CREATE INDEX "saml_relay_states_for_email_idx" ON "auth"."saml_relay_states" USING "btree" ("for_email");



CREATE INDEX "saml_relay_states_sso_provider_id_idx" ON "auth"."saml_relay_states" USING "btree" ("sso_provider_id");



CREATE INDEX "scim_tokens_expires_at_idx" ON "auth"."scim_tokens" USING "btree" ("expires_at");



CREATE INDEX "scim_tokens_revoked_at_idx" ON "auth"."scim_tokens" USING "btree" ("revoked_at");



CREATE INDEX "scim_tokens_sso_provider_id_idx" ON "auth"."scim_tokens" USING "btree" ("sso_provider_id");



CREATE UNIQUE INDEX "scim_tokens_token_hash_key" ON "auth"."scim_tokens" USING "btree" ("token_hash");



CREATE INDEX "scim_users_created_at_idx" ON "auth"."scim_users" USING "btree" ("sso_provider_id", "created_at", "id") WHERE ("deleted_at" IS NULL);



CREATE INDEX "scim_users_deleted_at_idx" ON "auth"."scim_users" USING "btree" ("deleted_at");



CREATE UNIQUE INDEX "scim_users_external_id_key" ON "auth"."scim_users" USING "btree" ("sso_provider_id", "external_id") WHERE (("external_id" IS NOT NULL) AND ("deleted_at" IS NULL));



CREATE INDEX "scim_users_id_idx" ON "auth"."scim_users" USING "btree" ("sso_provider_id", "id") WHERE ("deleted_at" IS NULL);



CREATE INDEX "scim_users_sso_provider_id_idx" ON "auth"."scim_users" USING "btree" ("sso_provider_id");



CREATE INDEX "scim_users_updated_at_idx" ON "auth"."scim_users" USING "btree" ("sso_provider_id", "updated_at", "id") WHERE ("deleted_at" IS NULL);



CREATE INDEX "scim_users_user_id_idx" ON "auth"."scim_users" USING "btree" ("user_id");



CREATE INDEX "scim_users_user_name_idx" ON "auth"."scim_users" USING "btree" ("sso_provider_id", "user_name" COLLATE "C", "id") WHERE ("deleted_at" IS NULL);



CREATE UNIQUE INDEX "scim_users_user_name_key" ON "auth"."scim_users" USING "btree" ("sso_provider_id", "user_name") WHERE ("deleted_at" IS NULL);



CREATE INDEX "sessions_not_after_idx" ON "auth"."sessions" USING "btree" ("not_after" DESC);



CREATE INDEX "sessions_oauth_client_id_idx" ON "auth"."sessions" USING "btree" ("oauth_client_id");



CREATE INDEX "sessions_user_id_idx" ON "auth"."sessions" USING "btree" ("user_id");



CREATE UNIQUE INDEX "sso_domains_domain_idx" ON "auth"."sso_domains" USING "btree" ("lower"("domain"));



CREATE INDEX "sso_domains_sso_provider_id_idx" ON "auth"."sso_domains" USING "btree" ("sso_provider_id");



CREATE UNIQUE INDEX "sso_providers_resource_id_idx" ON "auth"."sso_providers" USING "btree" ("lower"("resource_id"));



CREATE INDEX "sso_providers_resource_id_pattern_idx" ON "auth"."sso_providers" USING "btree" ("resource_id" "text_pattern_ops");



CREATE UNIQUE INDEX "unique_phone_factor_per_user" ON "auth"."mfa_factors" USING "btree" ("user_id", "phone");



CREATE INDEX "user_id_created_at_idx" ON "auth"."sessions" USING "btree" ("user_id", "created_at");



CREATE UNIQUE INDEX "users_email_partial_key" ON "auth"."users" USING "btree" ("email") WHERE ("is_sso_user" = false);



COMMENT ON INDEX "auth"."users_email_partial_key" IS 'Auth: A partial unique index that applies only when is_sso_user is false';



CREATE INDEX "users_instance_id_email_idx" ON "auth"."users" USING "btree" ("instance_id", "lower"(("email")::"text"));



CREATE INDEX "users_instance_id_idx" ON "auth"."users" USING "btree" ("instance_id");



CREATE INDEX "users_is_anonymous_idx" ON "auth"."users" USING "btree" ("is_anonymous");



CREATE INDEX "webauthn_challenges_expires_at_idx" ON "auth"."webauthn_challenges" USING "btree" ("expires_at");



CREATE INDEX "webauthn_challenges_user_id_idx" ON "auth"."webauthn_challenges" USING "btree" ("user_id");



CREATE UNIQUE INDEX "webauthn_credentials_credential_id_key" ON "auth"."webauthn_credentials" USING "btree" ("credential_id");



CREATE INDEX "webauthn_credentials_user_id_idx" ON "auth"."webauthn_credentials" USING "btree" ("user_id");



CREATE INDEX "agent_grants_tenant_idx" ON "public"."agent_grants" USING "btree" ("tenant_id", "created_at" DESC);



CREATE INDEX "agent_grants_user_idx" ON "public"."agent_grants" USING "btree" ("user_id", "created_at" DESC);



CREATE INDEX "agent_operations_grant_idx" ON "public"."agent_operations" USING "btree" ("grant_id", "created_at" DESC);



CREATE INDEX "agent_operations_target_idx" ON "public"."agent_operations" USING "btree" ("target_key", "status") WHERE ("target_key" IS NOT NULL);



CREATE INDEX "agent_operations_tenant_idx" ON "public"."agent_operations" USING "btree" ("tenant_id", "created_at" DESC);



CREATE INDEX "agent_tokens_grant_idx" ON "public"."agent_tokens" USING "btree" ("grant_id");



CREATE INDEX "assistant_interactions_tenant_created_idx" ON "public"."assistant_interactions" USING "btree" ("tenant_id", "created_at" DESC);



CREATE INDEX "assistant_knowledge_tenant_idx" ON "public"."assistant_knowledge" USING "btree" ("tenant_id", "active", "created_at" DESC);



CREATE INDEX "coach_messages_recipient_coach_user_id_idx" ON "public"."coach_messages" USING "btree" ("recipient_coach_user_id") WHERE ("recipient_coach_user_id" IS NOT NULL);



CREATE INDEX "coaching_measurements_booking_id_recorded_on_idx" ON "public"."coaching_measurements" USING "btree" ("booking_id", "recorded_on");



CREATE INDEX "crm_channel_diagnostics_correlation" ON "public"."crm_channel_diagnostics" USING "btree" ("correlation_id", "created_at");



CREATE INDEX "crm_channel_diagnostics_retention" ON "public"."crm_channel_diagnostics" USING "btree" ("created_at");



CREATE INDEX "crm_channel_diagnostics_scope" ON "public"."crm_channel_diagnostics" USING "btree" ("tenant_id", "location_id", "created_at" DESC, "id");



CREATE UNIQUE INDEX "crm_contact_list_private_name" ON "public"."crm_contact_lists" USING "btree" ("location_id", "user_id", "lower"(TRIM(BOTH FROM "name"))) WHERE ("scope" = 'private'::"text");



CREATE UNIQUE INDEX "crm_contact_list_shared_name" ON "public"."crm_contact_lists" USING "btree" ("location_id", "lower"(TRIM(BOTH FROM "name"))) WHERE ("scope" = 'location'::"text");



CREATE UNIQUE INDEX "crm_messaging_provider_dedupe" ON "public"."crm_messaging_attempts" USING "btree" ("location_id", "channel", "provider_id") WHERE ("provider_id" IS NOT NULL);



CREATE UNIQUE INDEX "crm_one_evaluation_per_prospect" ON "public"."bookings" USING "btree" ("crm_prospect_id") WHERE (("crm_prospect_id" IS NOT NULL) AND ("status" <> ALL (ARRAY['cancelled'::"text", 'no_show'::"text"])));



CREATE INDEX "crm_suite_location_kind" ON "public"."crm_suite_records" USING "btree" ("location_id", "kind", "created_at");



CREATE INDEX "crm_thread_phone" ON "public"."crm_threads" USING "btree" ("location_id", "phone");



CREATE UNIQUE INDEX "hq_invites_email_pending_unique" ON "public"."hq_invites" USING "btree" ("email") WHERE ("status" = 'pending'::"text");



CREATE INDEX "idx_assignments_coach_status" ON "public"."assignments" USING "btree" ("coach_user_id", "status");



CREATE INDEX "idx_assignments_coach_user_id" ON "public"."assignments" USING "btree" ("coach_user_id");



CREATE INDEX "idx_assignments_drill_video_id" ON "public"."assignments" USING "btree" ("drill_video_id");



CREATE INDEX "idx_assignments_due_date" ON "public"."assignments" USING "btree" ("due_date");



CREATE INDEX "idx_assignments_family_id" ON "public"."assignments" USING "btree" ("family_id");



CREATE INDEX "idx_assignments_kid_id" ON "public"."assignments" USING "btree" ("kid_id");



CREATE INDEX "idx_assignments_kid_status" ON "public"."assignments" USING "btree" ("kid_id", "status");



CREATE INDEX "idx_assignments_tenant_id" ON "public"."assignments" USING "btree" ("tenant_id");



CREATE INDEX "idx_booking_reminder_log_booking_id" ON "public"."booking_reminder_log" USING "btree" ("booking_id");



CREATE INDEX "idx_booking_reminder_log_sent_at" ON "public"."booking_reminder_log" USING "btree" ("sent_at");



CREATE INDEX "idx_bookings_coach_id" ON "public"."bookings" USING "btree" ("coach_id");



CREATE INDEX "idx_bookings_kid_id" ON "public"."bookings" USING "btree" ("kid_id");



CREATE INDEX "idx_bookings_location_id" ON "public"."bookings" USING "btree" ("location_id");



CREATE INDEX "idx_bookings_scheduled_start" ON "public"."bookings" USING "btree" ("scheduled_start");



CREATE INDEX "idx_bookings_session_type_id" ON "public"."bookings" USING "btree" ("session_type_id");



CREATE INDEX "idx_bookings_tenant_id" ON "public"."bookings" USING "btree" ("tenant_id");



CREATE INDEX "idx_bookings_tenant_location_scheduled_start" ON "public"."bookings" USING "btree" ("tenant_id", "location_id", "scheduled_start");



CREATE INDEX "idx_bw_claim_deadline" ON "public"."booking_waitlist" USING "btree" ("claim_deadline") WHERE ("status" = 'notified'::"text");



CREATE INDEX "idx_bw_family_id" ON "public"."booking_waitlist" USING "btree" ("family_id");



CREATE INDEX "idx_bw_kid_id" ON "public"."booking_waitlist" USING "btree" ("kid_id");



CREATE INDEX "idx_bw_session_slot_key" ON "public"."booking_waitlist" USING "btree" ("session_slot_key");



CREATE INDEX "idx_bw_status" ON "public"."booking_waitlist" USING "btree" ("status");



CREATE INDEX "idx_bw_tenant_id" ON "public"."booking_waitlist" USING "btree" ("tenant_id");



CREATE INDEX "idx_coach_availability_coach_id" ON "public"."coach_availability" USING "btree" ("coach_id");



CREATE INDEX "idx_coach_availability_location_id" ON "public"."coach_availability" USING "btree" ("location_id");



CREATE INDEX "idx_coach_availability_tenant_id" ON "public"."coach_availability" USING "btree" ("tenant_id");



CREATE INDEX "idx_coach_locations_coach_id" ON "public"."coach_locations" USING "btree" ("coach_id");



CREATE INDEX "idx_coach_locations_location_id" ON "public"."coach_locations" USING "btree" ("location_id");



CREATE INDEX "idx_coach_messages_created_at" ON "public"."coach_messages" USING "btree" ("created_at" DESC);



CREATE INDEX "idx_coach_messages_recipient_family_id" ON "public"."coach_messages" USING "btree" ("recipient_family_id");



CREATE INDEX "idx_coach_messages_recipient_kid_id" ON "public"."coach_messages" USING "btree" ("recipient_kid_id");



CREATE INDEX "idx_coach_messages_sender_user_id" ON "public"."coach_messages" USING "btree" ("sender_user_id");



CREATE INDEX "idx_coach_messages_tenant_id" ON "public"."coach_messages" USING "btree" ("tenant_id");



CREATE INDEX "idx_coach_messages_video_id" ON "public"."coach_messages" USING "btree" ("video_id");



CREATE INDEX "idx_coaches_primary_location_id" ON "public"."coaches" USING "btree" ("primary_location_id");



CREATE INDEX "idx_coaches_tenant_id" ON "public"."coaches" USING "btree" ("tenant_id");



CREATE INDEX "idx_device_tokens_tenant_id" ON "public"."device_tokens" USING "btree" ("tenant_id");



CREATE INDEX "idx_device_tokens_user_id" ON "public"."device_tokens" USING "btree" ("user_id");



CREATE INDEX "idx_families_primary_location_id" ON "public"."families" USING "btree" ("primary_location_id");



CREATE INDEX "idx_families_tenant_id" ON "public"."families" USING "btree" ("tenant_id");



CREATE INDEX "idx_family_waivers_family_id" ON "public"."family_waivers" USING "btree" ("family_id");



CREATE INDEX "idx_family_waivers_waiver_id" ON "public"."family_waivers" USING "btree" ("waiver_id");



CREATE INDEX "idx_kid_achievements_kid" ON "public"."kid_achievements" USING "btree" ("kid_id");



CREATE INDEX "idx_kid_achievements_tenant" ON "public"."kid_achievements" USING "btree" ("tenant_id");



CREATE INDEX "idx_kid_capture_links_kid_id" ON "public"."kid_capture_links" USING "btree" ("kid_id");



CREATE INDEX "idx_kid_capture_links_poll_cursor" ON "public"."kid_capture_links" USING "btree" ("association_status", "next_poll_at" NULLS FIRST, "last_polled_at" NULLS FIRST) WHERE ("association_status" = 'active'::"text");



CREATE INDEX "idx_kid_capture_links_tenant_id" ON "public"."kid_capture_links" USING "btree" ("tenant_id");



CREATE INDEX "idx_kid_swing_favorites_parent" ON "public"."kid_swing_favorites" USING "btree" ("parent_user_id", "created_at" DESC);



CREATE INDEX "idx_kid_swing_favorites_swing" ON "public"."kid_swing_favorites" USING "btree" ("swing_id");



CREATE INDEX "idx_kid_swing_favorites_tenant_id" ON "public"."kid_swing_favorites" USING "btree" ("tenant_id");



CREATE INDEX "idx_kids_family_id" ON "public"."kids" USING "btree" ("family_id");



CREATE INDEX "idx_locations_tenant_id" ON "public"."locations" USING "btree" ("tenant_id");



CREATE INDEX "idx_membership_admin_events_membership" ON "public"."membership_admin_events" USING "btree" ("membership_id");



CREATE INDEX "idx_membership_admin_events_tenant" ON "public"."membership_admin_events" USING "btree" ("tenant_id", "created_at" DESC);



CREATE INDEX "idx_orders_created_at" ON "public"."orders" USING "btree" ("created_at" DESC);



CREATE INDEX "idx_orders_family_id" ON "public"."orders" USING "btree" ("family_id");



CREATE INDEX "idx_orders_fulfilled_by" ON "public"."orders" USING "btree" ("fulfilled_by_user_id");



CREATE INDEX "idx_orders_kid_id" ON "public"."orders" USING "btree" ("kid_id");



CREATE INDEX "idx_orders_product_id" ON "public"."orders" USING "btree" ("product_id");



CREATE INDEX "idx_orders_tenant_id" ON "public"."orders" USING "btree" ("tenant_id");



CREATE INDEX "idx_personal_bests_kid_id" ON "public"."personal_bests" USING "btree" ("kid_id");



CREATE INDEX "idx_personal_bests_tenant_id" ON "public"."personal_bests" USING "btree" ("tenant_id");



CREATE INDEX "idx_personal_bests_tenant_metric" ON "public"."personal_bests" USING "btree" ("tenant_id", "metric");



CREATE INDEX "idx_points_ledger_kid_id_created_at" ON "public"."points_ledger" USING "btree" ("kid_id", "created_at" DESC);



CREATE INDEX "idx_points_ledger_tenant_id" ON "public"."points_ledger" USING "btree" ("tenant_id");



CREATE INDEX "idx_products_active_sort" ON "public"."products" USING "btree" ("tenant_id", "is_active", "sort_order");



CREATE INDEX "idx_products_tenant_id" ON "public"."products" USING "btree" ("tenant_id");



CREATE INDEX "idx_scheduled_charges_family" ON "public"."scheduled_charges" USING "btree" ("family_id");



CREATE INDEX "idx_scheduled_charges_membership" ON "public"."scheduled_charges" USING "btree" ("membership_id");



CREATE INDEX "idx_scheduled_charges_pending" ON "public"."scheduled_charges" USING "btree" ("status", "charge_date") WHERE ("status" = 'pending'::"text");



CREATE INDEX "idx_session_types_tenant_id" ON "public"."session_types" USING "btree" ("tenant_id");



CREATE INDEX "idx_sessions_booking_id" ON "public"."sessions" USING "btree" ("booking_id");



CREATE INDEX "idx_sessions_coach_id" ON "public"."sessions" USING "btree" ("coach_id");



CREATE INDEX "idx_sessions_kid_id_started_at" ON "public"."sessions" USING "btree" ("kid_id", "started_at" DESC);



CREATE INDEX "idx_sessions_tenant_id" ON "public"."sessions" USING "btree" ("tenant_id");



CREATE INDEX "idx_staff_locations_location_id" ON "public"."staff_locations" USING "btree" ("location_id");



CREATE INDEX "idx_staff_locations_tenant_id" ON "public"."staff_locations" USING "btree" ("tenant_id");



CREATE INDEX "idx_staff_locations_user_id" ON "public"."staff_locations" USING "btree" ("user_id");



CREATE INDEX "idx_swings_kid_id_occurred_at" ON "public"."swings" USING "btree" ("kid_id", "occurred_at" DESC);



CREATE INDEX "idx_swings_session_id" ON "public"."swings" USING "btree" ("session_id");



CREATE INDEX "idx_swings_tenant_id" ON "public"."swings" USING "btree" ("tenant_id");



CREATE INDEX "idx_tenant_config_tenant_id" ON "public"."tenant_config" USING "btree" ("tenant_id");



CREATE INDEX "idx_tenant_settings_tenant_id" ON "public"."tenant_settings" USING "btree" ("tenant_id");



CREATE INDEX "idx_videos_tenant_id" ON "public"."videos" USING "btree" ("tenant_id");



CREATE INDEX "idx_videos_tenant_purpose" ON "public"."videos" USING "btree" ("tenant_id", "purpose");



CREATE INDEX "idx_videos_uploaded_by_user_id" ON "public"."videos" USING "btree" ("uploaded_by_user_id");



CREATE INDEX "idx_waivers_active" ON "public"."waivers" USING "btree" ("tenant_id", "is_active") WHERE ("is_active" = true);



CREATE UNIQUE INDEX "idx_waivers_one_active_per_tenant" ON "public"."waivers" USING "btree" ("tenant_id") WHERE ("is_active" = true);



CREATE INDEX "idx_waivers_tenant_id" ON "public"."waivers" USING "btree" ("tenant_id");



CREATE INDEX "lesson_ratings_tenant_id_submitted_coach_id_idx" ON "public"."lesson_ratings" USING "btree" ("tenant_id", "submitted_coach_id");



CREATE INDEX "marketing_ad_account_links_ad_account_id_idx" ON "public"."marketing_ad_account_links" USING "btree" ("ad_account_id");



CREATE UNIQUE INDEX "marketing_ad_account_links_exclusive_ad_account" ON "public"."marketing_ad_account_links" USING "btree" ("ad_account_id") WHERE ("allow_shared" = false);



CREATE INDEX "marketing_report_queue" ON "public"."marketing_report_snapshots" USING "btree" ("next_attempt_at") WHERE ("state" = ANY (ARRAY['queued'::"text", 'error'::"text", 'running'::"text"]));



CREATE INDEX "memberships_family_idx" ON "public"."memberships" USING "btree" ("family_id");



CREATE INDEX "memberships_kid_idx" ON "public"."memberships" USING "btree" ("kid_id");



CREATE INDEX "memberships_pause_end_idx" ON "public"."memberships" USING "btree" ("pause_end") WHERE ("status" = 'paused'::"text");



CREATE INDEX "memberships_pause_scheduled_idx" ON "public"."memberships" USING "btree" ("payment_pause_scheduled_at") WHERE ("payment_pause_scheduled_at" IS NOT NULL);



CREATE INDEX "memberships_payment_failed_at_idx" ON "public"."memberships" USING "btree" ("payment_failed_at") WHERE ("payment_failed_at" IS NOT NULL);



CREATE INDEX "memberships_payment_paused_reason_idx" ON "public"."memberships" USING "btree" ("payment_paused_reason") WHERE ("payment_paused_reason" = 'payment_overdue'::"text");



CREATE INDEX "memberships_status_idx" ON "public"."memberships" USING "btree" ("status");



CREATE INDEX "memberships_tenant_idx" ON "public"."memberships" USING "btree" ("tenant_id");



CREATE INDEX "owner_notifications_tenant_active" ON "public"."owner_notifications" USING "btree" ("tenant_id", "dismissed", "created_at" DESC);



CREATE INDEX "payment_events_created_idx" ON "public"."payment_events" USING "btree" ("created_at" DESC);



CREATE INDEX "payment_events_family_idx" ON "public"."payment_events" USING "btree" ("family_id");



CREATE INDEX "payment_events_membership_idx" ON "public"."payment_events" USING "btree" ("membership_id");



CREATE INDEX "payment_events_status_idx" ON "public"."payment_events" USING "btree" ("status");



CREATE INDEX "payment_events_tenant_idx" ON "public"."payment_events" USING "btree" ("tenant_id");



CREATE INDEX "private_lesson_notes_recorded_by_booking_id_idx" ON "public"."private_lesson_notes" USING "btree" ("recorded_by", "booking_id");



CREATE INDEX "promo_codes_active_idx" ON "public"."promo_codes" USING "btree" ("tenant_id", "is_active");



CREATE UNIQUE INDEX "promo_codes_tenant_code_uniq" ON "public"."promo_codes" USING "btree" ("tenant_id", "lower"("code"));



CREATE INDEX "promo_codes_tenant_idx" ON "public"."promo_codes" USING "btree" ("tenant_id");



CREATE INDEX "retention_membership_history_tenant_id_membership_id_effect_idx" ON "public"."retention_membership_history" USING "btree" ("tenant_id", "membership_id", "effective_at", "recorded_at");



CREATE UNIQUE INDEX "retention_policy_version" ON "public"."retention_policies" USING "btree" ("tenant_id", (("policy" ->> 'version'::"text")));



CREATE INDEX "retention_segment_history_tenant_id_kid_id_effective_at_rec_idx" ON "public"."retention_segment_history" USING "btree" ("tenant_id", "kid_id", "effective_at", "recorded_at");



CREATE INDEX "self_reported_games_kid_date" ON "public"."self_reported_games" USING "btree" ("kid_id", "game_date" DESC);



CREATE INDEX "self_reported_games_tenant" ON "public"."self_reported_games" USING "btree" ("tenant_id", "game_date" DESC);



CREATE INDEX "training_assignments_tenant_user" ON "public"."training_assignments" USING "btree" ("tenant_id", "user_id");



CREATE INDEX "training_courses_tenant" ON "public"."training_courses" USING "btree" ("tenant_id");



CREATE INDEX "training_courses_tenant_position" ON "public"."training_courses" USING "btree" ("tenant_id", "position");



CREATE UNIQUE INDEX "training_source_unique" ON "public"."training_courses" USING "btree" ("tenant_id", "source_id") WHERE ("source_id" IS NOT NULL);



CREATE INDEX "training_video_views_kid_viewed_idx" ON "public"."training_video_views" USING "btree" ("kid_id", "viewed_at" DESC);



CREATE INDEX "training_video_views_video_idx" ON "public"."training_video_views" USING "btree" ("training_video_id");



CREATE INDEX "training_videos_tenant_category_idx" ON "public"."training_videos" USING "btree" ("tenant_id", "category", "published_at" DESC NULLS LAST);



CREATE INDEX "training_videos_tenant_featured_idx" ON "public"."training_videos" USING "btree" ("tenant_id", "featured", "published_at" DESC NULLS LAST) WHERE (("featured" = true) AND ("published_at" IS NOT NULL));



CREATE INDEX "training_videos_tenant_published_idx" ON "public"."training_videos" USING "btree" ("tenant_id", "published_at" DESC NULLS LAST);



CREATE UNIQUE INDEX "uniq_notification_log_kid_event_period" ON "public"."notification_log" USING "btree" ("tenant_id", "kid_id", "event_type", "period_key") WHERE ("kid_id" IS NOT NULL);



CREATE UNIQUE INDEX "uniq_notification_log_user_event_period" ON "public"."notification_log" USING "btree" ("tenant_id", "user_id", "event_type", "period_key") WHERE (("user_id" IS NOT NULL) AND ("kid_id" IS NULL));



CREATE UNIQUE INDEX "uniq_points_ledger_achievement_bonus" ON "public"."points_ledger" USING "btree" ("reference_id") WHERE (("reason" = 'achievement_bonus'::"text") AND ("reference_type" = 'achievement'::"text"));



CREATE UNIQUE INDEX "uniq_points_ledger_assignment_completion" ON "public"."points_ledger" USING "btree" ("reference_id") WHERE (("reason" = 'assignment_completed'::"text") AND ("reference_type" = 'assignment'::"text"));



CREATE UNIQUE INDEX "uniq_points_ledger_booking_completion" ON "public"."points_ledger" USING "btree" ("reference_id") WHERE (("reason" = 'session_attended'::"text") AND ("reference_type" = 'booking'::"text"));



CREATE UNIQUE INDEX "uniq_points_ledger_pr_hit" ON "public"."points_ledger" USING "btree" ("reference_id") WHERE (("reason" = 'pr_hit'::"text") AND ("reference_type" = 'swing'::"text"));



CREATE UNIQUE INDEX "uniq_points_ledger_weekly_visit_bonus" ON "public"."points_ledger" USING "btree" ("reference_id") WHERE (("reason" = 'weekly_visit_bonus'::"text") AND ("reference_type" = 'booking'::"text"));



CREATE UNIQUE INDEX "uniq_sessions_capture" ON "public"."sessions" USING "btree" ("capture_source", "capture_session_id");



CREATE OR REPLACE TRIGGER "on_auth_user_created" AFTER INSERT ON "auth"."users" FOR EACH ROW EXECUTE FUNCTION "public"."handle_new_user"();



CREATE OR REPLACE TRIGGER "aa_crm_lead_conflicts" BEFORE INSERT OR UPDATE ON "public"."bookings" FOR EACH ROW EXECUTE FUNCTION "public"."crm_lead_conflict_guard"();



CREATE OR REPLACE TRIGGER "coaching_audit_history" BEFORE DELETE OR UPDATE ON "public"."coaching_audit" FOR EACH ROW EXECUTE FUNCTION "public"."coaching_history_immutable"();



CREATE OR REPLACE TRIGGER "crm_booking_observer" AFTER INSERT OR UPDATE OF "scheduled_start", "status" ON "public"."bookings" FOR EACH ROW EXECUTE FUNCTION "public"."crm_booking_observer"();



CREATE OR REPLACE TRIGGER "crm_locations_after_location_insert" AFTER INSERT ON "public"."locations" FOR EACH ROW EXECUTE FUNCTION "public"."crm_ensure_location_row"();



CREATE OR REPLACE TRIGGER "crm_messaging_old_queue_guard" BEFORE INSERT OR UPDATE ON "public"."crm_outbox" FOR EACH ROW EXECUTE FUNCTION "public"."crm_messaging_old_queue_guard"();



CREATE OR REPLACE TRIGGER "crm_prospect_guard" BEFORE INSERT OR UPDATE ON "public"."bookings" FOR EACH ROW EXECUTE FUNCTION "public"."crm_prospect_guard"();



CREATE OR REPLACE TRIGGER "crm_reminder_observer" AFTER INSERT OR UPDATE OF "scheduled_start", "status" ON "public"."bookings" FOR EACH ROW EXECUTE FUNCTION "public"."crm_reminder_observer"();



CREATE OR REPLACE TRIGGER "crm_suite_booking" AFTER INSERT OR UPDATE OF "scheduled_start", "status" ON "public"."bookings" FOR EACH ROW EXECUTE FUNCTION "public"."crm_suite_booking_event"();



CREATE OR REPLACE TRIGGER "crm_suite_enrollment" AFTER INSERT OR UPDATE OF "status" ON "public"."memberships" FOR EACH ROW EXECUTE FUNCTION "public"."crm_suite_enrollment_event"();



CREATE OR REPLACE TRIGGER "enforce_booking_reservation" BEFORE INSERT OR UPDATE ON "public"."bookings" FOR EACH ROW EXECUTE FUNCTION "public"."enforce_booking_reservation"();



CREATE OR REPLACE TRIGGER "guard_booking_mutations" BEFORE INSERT OR UPDATE ON "public"."bookings" FOR EACH ROW EXECUTE FUNCTION "public"."guard_booking_mutations"();



CREATE OR REPLACE TRIGGER "guard_camp_booking" BEFORE INSERT OR UPDATE ON "public"."bookings" FOR EACH ROW EXECUTE FUNCTION "public"."guard_camp_booking"();



CREATE OR REPLACE TRIGGER "guard_camp_resource_configuration" BEFORE UPDATE ON "public"."scheduling_resources" FOR EACH ROW EXECUTE FUNCTION "public"."guard_camp_resource_configuration"();



CREATE OR REPLACE TRIGGER "marketing_ad_account_links_guard" BEFORE INSERT OR UPDATE ON "public"."marketing_ad_account_links" FOR EACH ROW EXECUTE FUNCTION "public"."marketing_ad_account_links_guard"();



CREATE OR REPLACE TRIGGER "marketing_ad_account_links_set_updated_at" BEFORE UPDATE ON "public"."marketing_ad_account_links" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "measurement_history" BEFORE DELETE OR UPDATE ON "public"."coaching_measurements" FOR EACH ROW EXECUTE FUNCTION "public"."coaching_history_immutable"();



CREATE OR REPLACE TRIGGER "note_history" BEFORE DELETE OR UPDATE ON "public"."private_lesson_notes" FOR EACH ROW EXECUTE FUNCTION "public"."coaching_history_immutable"();



CREATE OR REPLACE TRIGGER "rating_history" BEFORE DELETE OR UPDATE ON "public"."lesson_ratings" FOR EACH ROW EXECUTE FUNCTION "public"."coaching_history_immutable"();



CREATE OR REPLACE TRIGGER "require_booking_cancellation_policy" BEFORE UPDATE ON "public"."bookings" FOR EACH ROW EXECUTE FUNCTION "public"."require_booking_cancellation_policy"();



CREATE OR REPLACE TRIGGER "require_booking_resource" BEFORE INSERT OR UPDATE ON "public"."bookings" FOR EACH ROW EXECUTE FUNCTION "public"."require_booking_resource"();



CREATE OR REPLACE TRIGGER "retention_family_capture" AFTER UPDATE ON "public"."families" FOR EACH ROW EXECUTE FUNCTION "public"."retention_capture_family"();



CREATE OR REPLACE TRIGGER "retention_kid_capture" AFTER INSERT OR UPDATE ON "public"."kids" FOR EACH ROW EXECUTE FUNCTION "public"."retention_capture_kid"();



CREATE OR REPLACE TRIGGER "retention_location_capture" AFTER INSERT OR UPDATE ON "public"."locations" FOR EACH ROW EXECUTE FUNCTION "public"."retention_capture_location"();



CREATE OR REPLACE TRIGGER "retention_membership_capture" AFTER INSERT OR DELETE OR UPDATE ON "public"."memberships" FOR EACH ROW EXECUTE FUNCTION "public"."retention_capture_membership"();



CREATE OR REPLACE TRIGGER "retention_no_mutation" BEFORE DELETE OR UPDATE ON "public"."retention_coverage" FOR EACH ROW EXECUTE FUNCTION "public"."retention_immutable"();



CREATE OR REPLACE TRIGGER "retention_no_mutation" BEFORE DELETE OR UPDATE ON "public"."retention_membership_history" FOR EACH ROW EXECUTE FUNCTION "public"."retention_immutable"();



CREATE OR REPLACE TRIGGER "retention_no_mutation" BEFORE DELETE OR UPDATE ON "public"."retention_policies" FOR EACH ROW EXECUTE FUNCTION "public"."retention_immutable"();



CREATE OR REPLACE TRIGGER "retention_no_mutation" BEFORE DELETE OR UPDATE ON "public"."retention_reporting_locations" FOR EACH ROW EXECUTE FUNCTION "public"."retention_immutable"();



CREATE OR REPLACE TRIGGER "retention_no_mutation" BEFORE DELETE OR UPDATE ON "public"."retention_segment_history" FOR EACH ROW EXECUTE FUNCTION "public"."retention_immutable"();



CREATE OR REPLACE TRIGGER "training_videos_set_updated_at" BEFORE UPDATE ON "public"."training_videos" FOR EACH ROW EXECUTE FUNCTION "public"."tg_training_videos_set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_achievements_after_assignments_review" AFTER UPDATE ON "public"."assignments" FOR EACH ROW EXECUTE FUNCTION "public"."_achievements_after_assignments_review"();



CREATE OR REPLACE TRIGGER "trg_achievements_after_coach_messages" AFTER INSERT ON "public"."coach_messages" FOR EACH ROW EXECUTE FUNCTION "public"."_achievements_after_coach_messages"();



CREATE OR REPLACE TRIGGER "trg_achievements_after_orders" AFTER INSERT ON "public"."orders" FOR EACH ROW EXECUTE FUNCTION "public"."_achievements_after_orders"();



CREATE OR REPLACE TRIGGER "trg_achievements_after_personal_bests" AFTER INSERT ON "public"."personal_bests" FOR EACH ROW EXECUTE FUNCTION "public"."_achievements_after_personal_bests"();



CREATE OR REPLACE TRIGGER "trg_achievements_after_points_ledger" AFTER INSERT ON "public"."points_ledger" FOR EACH ROW EXECUTE FUNCTION "public"."_achievements_after_points_ledger"();



CREATE OR REPLACE TRIGGER "trg_achievements_after_swings" AFTER INSERT ON "public"."swings" FOR EACH ROW EXECUTE FUNCTION "public"."_achievements_after_swings"();



CREATE OR REPLACE TRIGGER "trg_assignments_updated_at" BEFORE UPDATE ON "public"."assignments" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_booking_waitlist_updated_at" BEFORE UPDATE ON "public"."booking_waitlist" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_bookings_award_weekly_visit_points" AFTER UPDATE OF "status" ON "public"."bookings" FOR EACH ROW EXECUTE FUNCTION "public"."award_weekly_visit_points"();



CREATE OR REPLACE TRIGGER "trg_bookings_promote_waitlist" AFTER UPDATE OF "status" ON "public"."bookings" FOR EACH ROW EXECUTE FUNCTION "public"."trg_promote_waitlist_on_cancel"();



CREATE OR REPLACE TRIGGER "trg_bookings_updated_at" BEFORE UPDATE ON "public"."bookings" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_coach_messages_updated_at" BEFORE UPDATE ON "public"."coach_messages" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_coaches_updated_at" BEFORE UPDATE ON "public"."coaches" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_device_tokens_updated_at" BEFORE UPDATE ON "public"."device_tokens" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_families_updated_at" BEFORE UPDATE ON "public"."families" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_kid_capture_links_updated_at" BEFORE UPDATE ON "public"."kid_capture_links" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_kids_updated_at" BEFORE UPDATE ON "public"."kids" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_locations_updated_at" BEFORE UPDATE ON "public"."locations" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_notify_cancel_requested" AFTER UPDATE OF "cancel_requested_at" ON "public"."memberships" FOR EACH ROW EXECUTE FUNCTION "public"."after_membership_cancel_requested"();



CREATE OR REPLACE TRIGGER "trg_notify_waiver_signed" AFTER INSERT ON "public"."family_waivers" FOR EACH ROW EXECUTE FUNCTION "public"."after_family_waiver_signed"();



CREATE OR REPLACE TRIGGER "trg_orders_updated_at" BEFORE UPDATE ON "public"."orders" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_personal_bests_updated_at" BEFORE UPDATE ON "public"."personal_bests" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_products_updated_at" BEFORE UPDATE ON "public"."products" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_session_types_updated_at" BEFORE UPDATE ON "public"."session_types" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_sessions_updated_at" BEFORE UPDATE ON "public"."sessions" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_swings_detect_pr" AFTER INSERT ON "public"."swings" FOR EACH ROW EXECUTE FUNCTION "public"."detect_swing_pr"();



CREATE OR REPLACE TRIGGER "trg_tenant_config_updated_at" BEFORE UPDATE ON "public"."tenant_config" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_tenant_settings_updated_at" BEFORE UPDATE ON "public"."tenant_settings" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_tenants_updated_at" BEFORE UPDATE ON "public"."tenants" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_validate_booking_location" BEFORE INSERT ON "public"."bookings" FOR EACH ROW EXECUTE FUNCTION "public"."validate_booking_location"();



CREATE OR REPLACE TRIGGER "trg_videos_updated_at" BEFORE UPDATE ON "public"."videos" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "zz_crm_suite_booking_projection" AFTER INSERT OR UPDATE OF "status", "scheduled_start", "scheduled_end" ON "public"."bookings" FOR EACH ROW EXECUTE FUNCTION "public"."crm_suite_booking_projection"();



ALTER TABLE ONLY "auth"."identities"
    ADD CONSTRAINT "identities_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "auth"."mfa_amr_claims"
    ADD CONSTRAINT "mfa_amr_claims_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "auth"."sessions"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "auth"."mfa_challenges"
    ADD CONSTRAINT "mfa_challenges_auth_factor_id_fkey" FOREIGN KEY ("factor_id") REFERENCES "auth"."mfa_factors"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "auth"."mfa_factors"
    ADD CONSTRAINT "mfa_factors_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "auth"."mfa_recovery_code_sets"
    ADD CONSTRAINT "mfa_recovery_code_sets_mfa_factor_id_fkey" FOREIGN KEY ("mfa_factor_id") REFERENCES "auth"."mfa_factors"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "auth"."mfa_recovery_code_sets"
    ADD CONSTRAINT "mfa_recovery_code_sets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "auth"."mfa_recovery_codes"
    ADD CONSTRAINT "mfa_recovery_codes_mfa_recovery_code_set_id_fkey" FOREIGN KEY ("mfa_recovery_code_set_id") REFERENCES "auth"."mfa_recovery_code_sets"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "auth"."oauth_authorizations"
    ADD CONSTRAINT "oauth_authorizations_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "auth"."oauth_clients"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "auth"."oauth_authorizations"
    ADD CONSTRAINT "oauth_authorizations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "auth"."oauth_consents"
    ADD CONSTRAINT "oauth_consents_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "auth"."oauth_clients"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "auth"."oauth_consents"
    ADD CONSTRAINT "oauth_consents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "auth"."one_time_tokens"
    ADD CONSTRAINT "one_time_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "auth"."refresh_tokens"
    ADD CONSTRAINT "refresh_tokens_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "auth"."sessions"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "auth"."saml_providers"
    ADD CONSTRAINT "saml_providers_sso_provider_id_fkey" FOREIGN KEY ("sso_provider_id") REFERENCES "auth"."sso_providers"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "auth"."saml_relay_states"
    ADD CONSTRAINT "saml_relay_states_flow_state_id_fkey" FOREIGN KEY ("flow_state_id") REFERENCES "auth"."flow_state"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "auth"."saml_relay_states"
    ADD CONSTRAINT "saml_relay_states_sso_provider_id_fkey" FOREIGN KEY ("sso_provider_id") REFERENCES "auth"."sso_providers"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "auth"."scim_tokens"
    ADD CONSTRAINT "scim_tokens_sso_provider_id_fkey" FOREIGN KEY ("sso_provider_id") REFERENCES "auth"."sso_providers"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "auth"."scim_users"
    ADD CONSTRAINT "scim_users_sso_provider_id_fkey" FOREIGN KEY ("sso_provider_id") REFERENCES "auth"."sso_providers"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "auth"."scim_users"
    ADD CONSTRAINT "scim_users_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "auth"."sessions"
    ADD CONSTRAINT "sessions_oauth_client_id_fkey" FOREIGN KEY ("oauth_client_id") REFERENCES "auth"."oauth_clients"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "auth"."sessions"
    ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "auth"."sso_domains"
    ADD CONSTRAINT "sso_domains_sso_provider_id_fkey" FOREIGN KEY ("sso_provider_id") REFERENCES "auth"."sso_providers"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "auth"."webauthn_challenges"
    ADD CONSTRAINT "webauthn_challenges_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "auth"."webauthn_credentials"
    ADD CONSTRAINT "webauthn_credentials_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."agent_auth_codes"
    ADD CONSTRAINT "agent_auth_codes_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."agent_clients"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."agent_auth_codes"
    ADD CONSTRAINT "agent_auth_codes_grant_id_fkey" FOREIGN KEY ("grant_id") REFERENCES "public"."agent_grants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."agent_grants"
    ADD CONSTRAINT "agent_grants_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."agent_clients"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."agent_grants"
    ADD CONSTRAINT "agent_grants_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."agent_operations"
    ADD CONSTRAINT "agent_operations_grant_id_fkey" FOREIGN KEY ("grant_id") REFERENCES "public"."agent_grants"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."agent_operations"
    ADD CONSTRAINT "agent_operations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."agent_tokens"
    ADD CONSTRAINT "agent_tokens_grant_id_fkey" FOREIGN KEY ("grant_id") REFERENCES "public"."agent_grants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."assignments"
    ADD CONSTRAINT "assignments_coach_user_id_fkey" FOREIGN KEY ("coach_user_id") REFERENCES "auth"."users"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."assignments"
    ADD CONSTRAINT "assignments_drill_video_id_fkey" FOREIGN KEY ("drill_video_id") REFERENCES "public"."videos"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."assignments"
    ADD CONSTRAINT "assignments_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "public"."families"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."assignments"
    ADD CONSTRAINT "assignments_kid_id_fkey" FOREIGN KEY ("kid_id") REFERENCES "public"."kids"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."assignments"
    ADD CONSTRAINT "assignments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."assistant_interactions"
    ADD CONSTRAINT "assistant_interactions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."assistant_knowledge"
    ADD CONSTRAINT "assistant_knowledge_source_interaction_id_fkey" FOREIGN KEY ("source_interaction_id") REFERENCES "public"."assistant_interactions"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."assistant_knowledge"
    ADD CONSTRAINT "assistant_knowledge_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."booking_creation_requests"
    ADD CONSTRAINT "booking_creation_requests_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."booking_creation_requests"
    ADD CONSTRAINT "booking_creation_requests_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."booking_creation_requests"
    ADD CONSTRAINT "booking_creation_requests_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."booking_friend_requests"
    ADD CONSTRAINT "booking_friend_requests_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."booking_friend_requests"
    ADD CONSTRAINT "booking_friend_requests_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."booking_instructor_history"
    ADD CONSTRAINT "booking_instructor_history_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."booking_instructor_history"
    ADD CONSTRAINT "booking_instructor_history_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."booking_instructor_history"
    ADD CONSTRAINT "booking_instructor_history_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id");



ALTER TABLE ONLY "public"."booking_instructor_history"
    ADD CONSTRAINT "booking_instructor_history_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."booking_reminder_log"
    ADD CONSTRAINT "booking_reminder_log_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."booking_series"
    ADD CONSTRAINT "booking_series_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."booking_series"
    ADD CONSTRAINT "booking_series_kid_id_fkey" FOREIGN KEY ("kid_id") REFERENCES "public"."kids"("id");



ALTER TABLE ONLY "public"."booking_series"
    ADD CONSTRAINT "booking_series_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id");



ALTER TABLE ONLY "public"."booking_series_occurrences"
    ADD CONSTRAINT "booking_series_occurrences_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."booking_series_occurrences"
    ADD CONSTRAINT "booking_series_occurrences_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id");



ALTER TABLE ONLY "public"."booking_series_occurrences"
    ADD CONSTRAINT "booking_series_occurrences_series_id_fkey" FOREIGN KEY ("series_id") REFERENCES "public"."booking_series"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."booking_series_occurrences"
    ADD CONSTRAINT "booking_series_occurrences_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."booking_series"
    ADD CONSTRAINT "booking_series_session_type_id_fkey" FOREIGN KEY ("session_type_id") REFERENCES "public"."session_types"("id");



ALTER TABLE ONLY "public"."booking_series"
    ADD CONSTRAINT "booking_series_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."booking_waitlist"
    ADD CONSTRAINT "booking_waitlist_claimed_booking_id_fkey" FOREIGN KEY ("claimed_booking_id") REFERENCES "public"."bookings"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."booking_waitlist"
    ADD CONSTRAINT "booking_waitlist_coach_id_fkey" FOREIGN KEY ("coach_id") REFERENCES "public"."coaches"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."booking_waitlist"
    ADD CONSTRAINT "booking_waitlist_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "public"."families"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."booking_waitlist"
    ADD CONSTRAINT "booking_waitlist_kid_id_fkey" FOREIGN KEY ("kid_id") REFERENCES "public"."kids"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."booking_waitlist"
    ADD CONSTRAINT "booking_waitlist_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."booking_waitlist"
    ADD CONSTRAINT "booking_waitlist_session_type_id_fkey" FOREIGN KEY ("session_type_id") REFERENCES "public"."session_types"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."booking_waitlist"
    ADD CONSTRAINT "booking_waitlist_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."bookings"
    ADD CONSTRAINT "bookings_coach_id_fkey" FOREIGN KEY ("coach_id") REFERENCES "public"."coaches"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."bookings"
    ADD CONSTRAINT "bookings_crm_prospect_id_fkey" FOREIGN KEY ("crm_prospect_id") REFERENCES "public"."crm_threads"("id");



ALTER TABLE ONLY "public"."bookings"
    ADD CONSTRAINT "bookings_kid_id_fkey" FOREIGN KEY ("kid_id") REFERENCES "public"."kids"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."bookings"
    ADD CONSTRAINT "bookings_lead_appointment_id_fkey" FOREIGN KEY ("lead_appointment_id") REFERENCES "public"."crm_lead_appointments"("id");



ALTER TABLE ONLY "public"."bookings"
    ADD CONSTRAINT "bookings_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."bookings"
    ADD CONSTRAINT "bookings_session_type_id_fkey" FOREIGN KEY ("session_type_id") REFERENCES "public"."session_types"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."bookings"
    ADD CONSTRAINT "bookings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."camp_draft_receipts"
    ADD CONSTRAINT "camp_draft_receipts_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."camp_draft_receipts"
    ADD CONSTRAINT "camp_draft_receipts_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "public"."camp_events"("id");



ALTER TABLE ONLY "public"."camp_draft_receipts"
    ADD CONSTRAINT "camp_draft_receipts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."camp_enrollments"
    ADD CONSTRAINT "camp_enrollments_confirmation_id_fkey" FOREIGN KEY ("confirmation_id") REFERENCES "public"."camp_purchase_confirmations"("id");



ALTER TABLE ONLY "public"."camp_enrollments"
    ADD CONSTRAINT "camp_enrollments_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "public"."camp_events"("id");



ALTER TABLE ONLY "public"."camp_enrollments"
    ADD CONSTRAINT "camp_enrollments_kid_id_fkey" FOREIGN KEY ("kid_id") REFERENCES "public"."kids"("id");



ALTER TABLE ONLY "public"."camp_enrollments"
    ADD CONSTRAINT "camp_enrollments_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id");



ALTER TABLE ONLY "public"."camp_enrollments"
    ADD CONSTRAINT "camp_enrollments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."camp_event_days"
    ADD CONSTRAINT "camp_event_days_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "public"."camp_events"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."camp_event_days"
    ADD CONSTRAINT "camp_event_days_location_id_cage_number_fkey" FOREIGN KEY ("location_id", "cage_number") REFERENCES "public"."scheduling_resources"("location_id", "cage_number");



ALTER TABLE ONLY "public"."camp_event_days"
    ADD CONSTRAINT "camp_event_days_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id");



ALTER TABLE ONLY "public"."camp_event_days"
    ADD CONSTRAINT "camp_event_days_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."camp_events"
    ADD CONSTRAINT "camp_events_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."camp_events"
    ADD CONSTRAINT "camp_events_financial_policy_approved_by_fkey" FOREIGN KEY ("financial_policy_approved_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."camp_events"
    ADD CONSTRAINT "camp_events_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id");



ALTER TABLE ONLY "public"."camp_events"
    ADD CONSTRAINT "camp_events_session_type_id_fkey" FOREIGN KEY ("session_type_id") REFERENCES "public"."session_types"("id");



ALTER TABLE ONLY "public"."camp_events"
    ADD CONSTRAINT "camp_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."camp_events"
    ADD CONSTRAINT "camp_events_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."camp_purchase_confirmations"
    ADD CONSTRAINT "camp_purchase_confirmations_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "public"."camp_events"("id");



ALTER TABLE ONLY "public"."camp_purchase_confirmations"
    ADD CONSTRAINT "camp_purchase_confirmations_kid_id_fkey" FOREIGN KEY ("kid_id") REFERENCES "public"."kids"("id");



ALTER TABLE ONLY "public"."camp_purchase_confirmations"
    ADD CONSTRAINT "camp_purchase_confirmations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."camp_roster_entries"
    ADD CONSTRAINT "camp_roster_entries_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."camp_roster_entries"
    ADD CONSTRAINT "camp_roster_entries_day_id_fkey" FOREIGN KEY ("day_id") REFERENCES "public"."camp_event_days"("id");



ALTER TABLE ONLY "public"."camp_roster_entries"
    ADD CONSTRAINT "camp_roster_entries_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "public"."camp_enrollments"("id");



ALTER TABLE ONLY "public"."camp_roster_entries"
    ADD CONSTRAINT "camp_roster_entries_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id");



ALTER TABLE ONLY "public"."camp_roster_entries"
    ADD CONSTRAINT "camp_roster_entries_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."coach_availability"
    ADD CONSTRAINT "coach_availability_coach_id_fkey" FOREIGN KEY ("coach_id") REFERENCES "public"."coaches"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."coach_availability"
    ADD CONSTRAINT "coach_availability_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."coach_availability"
    ADD CONSTRAINT "coach_availability_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."coach_locations"
    ADD CONSTRAINT "coach_locations_coach_id_fkey" FOREIGN KEY ("coach_id") REFERENCES "public"."coaches"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."coach_locations"
    ADD CONSTRAINT "coach_locations_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."coach_messages"
    ADD CONSTRAINT "coach_messages_recipient_coach_user_id_fkey" FOREIGN KEY ("recipient_coach_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."coach_messages"
    ADD CONSTRAINT "coach_messages_recipient_family_id_fkey" FOREIGN KEY ("recipient_family_id") REFERENCES "public"."families"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."coach_messages"
    ADD CONSTRAINT "coach_messages_recipient_kid_id_fkey" FOREIGN KEY ("recipient_kid_id") REFERENCES "public"."kids"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."coach_messages"
    ADD CONSTRAINT "coach_messages_sender_user_id_fkey" FOREIGN KEY ("sender_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."coach_messages"
    ADD CONSTRAINT "coach_messages_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."coach_messages"
    ADD CONSTRAINT "coach_messages_video_id_fkey" FOREIGN KEY ("video_id") REFERENCES "public"."videos"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."coaches"
    ADD CONSTRAINT "coaches_primary_location_id_fkey" FOREIGN KEY ("primary_location_id") REFERENCES "public"."locations"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."coaches"
    ADD CONSTRAINT "coaches_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."coaches"
    ADD CONSTRAINT "coaches_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."coaching_audit"
    ADD CONSTRAINT "coaching_audit_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."coaching_audit"
    ADD CONSTRAINT "coaching_audit_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."coaching_measurements"
    ADD CONSTRAINT "coaching_measurements_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id");



ALTER TABLE ONLY "public"."coaching_measurements"
    ADD CONSTRAINT "coaching_measurements_kid_id_fkey" FOREIGN KEY ("kid_id") REFERENCES "public"."kids"("id");



ALTER TABLE ONLY "public"."coaching_measurements"
    ADD CONSTRAINT "coaching_measurements_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id");



ALTER TABLE ONLY "public"."coaching_measurements"
    ADD CONSTRAINT "coaching_measurements_recorded_by_fkey" FOREIGN KEY ("recorded_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."coaching_measurements"
    ADD CONSTRAINT "coaching_measurements_replaces_id_fkey" FOREIGN KEY ("replaces_id") REFERENCES "public"."coaching_measurements"("id");



ALTER TABLE ONLY "public"."coaching_measurements"
    ADD CONSTRAINT "coaching_measurements_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."coaching_write_receipts"
    ADD CONSTRAINT "coaching_write_receipts_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."crm_actions"
    ADD CONSTRAINT "crm_actions_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."crm_locations"("location_id");



ALTER TABLE ONLY "public"."crm_actions"
    ADD CONSTRAINT "crm_actions_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "public"."crm_threads"("id");



ALTER TABLE ONLY "public"."crm_activity"
    ADD CONSTRAINT "crm_activity_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "public"."crm_threads"("id");



ALTER TABLE ONLY "public"."crm_channel_connections"
    ADD CONSTRAINT "crm_channel_connections_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."crm_locations"("location_id");



ALTER TABLE ONLY "public"."crm_channel_connections"
    ADD CONSTRAINT "crm_channel_connections_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."crm_contact_lists"
    ADD CONSTRAINT "crm_contact_lists_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."crm_locations"("location_id");



ALTER TABLE ONLY "public"."crm_contact_lists"
    ADD CONSTRAINT "crm_contact_lists_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."crm_contact_lists"
    ADD CONSTRAINT "crm_contact_lists_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."crm_contact_profiles"
    ADD CONSTRAINT "crm_contact_profiles_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."crm_locations"("location_id");



ALTER TABLE ONLY "public"."crm_contact_profiles"
    ADD CONSTRAINT "crm_contact_profiles_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."crm_evaluation_openings"
    ADD CONSTRAINT "crm_evaluation_openings_coach_id_fkey" FOREIGN KEY ("coach_id") REFERENCES "public"."coaches"("id");



ALTER TABLE ONLY "public"."crm_evaluation_openings"
    ADD CONSTRAINT "crm_evaluation_openings_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."crm_locations"("location_id");



ALTER TABLE ONLY "public"."crm_evaluation_openings"
    ADD CONSTRAINT "crm_evaluation_openings_session_type_id_fkey" FOREIGN KEY ("session_type_id") REFERENCES "public"."session_types"("id");



ALTER TABLE ONLY "public"."crm_evaluation_services"
    ADD CONSTRAINT "crm_evaluation_services_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."crm_locations"("location_id");



ALTER TABLE ONLY "public"."crm_evaluation_services"
    ADD CONSTRAINT "crm_evaluation_services_session_type_id_fkey" FOREIGN KEY ("session_type_id") REFERENCES "public"."session_types"("id");



ALTER TABLE ONLY "public"."crm_google_mailboxes"
    ADD CONSTRAINT "crm_google_mailboxes_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."crm_locations"("location_id");



ALTER TABLE ONLY "public"."crm_google_mailboxes"
    ADD CONSTRAINT "crm_google_mailboxes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."crm_google_oauth_states"
    ADD CONSTRAINT "crm_google_oauth_states_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."crm_google_mailboxes"("location_id");



ALTER TABLE ONLY "public"."crm_google_oauth_states"
    ADD CONSTRAINT "crm_google_oauth_states_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."crm_google_send_attempts"
    ADD CONSTRAINT "crm_google_send_attempts_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."crm_google_mailboxes"("location_id");



ALTER TABLE ONLY "public"."crm_google_send_attempts"
    ADD CONSTRAINT "crm_google_send_attempts_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "public"."crm_suite_records"("id");



ALTER TABLE ONLY "public"."crm_google_send_attempts"
    ADD CONSTRAINT "crm_google_send_attempts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."crm_ingress_events"
    ADD CONSTRAINT "crm_ingress_events_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."crm_locations"("location_id");



ALTER TABLE ONLY "public"."crm_ingress_events"
    ADD CONSTRAINT "crm_ingress_events_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "public"."crm_suite_records"("id");



ALTER TABLE ONLY "public"."crm_ingress_events"
    ADD CONSTRAINT "crm_ingress_events_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "public"."crm_threads"("id");



ALTER TABLE ONLY "public"."crm_internal_tasks"
    ADD CONSTRAINT "crm_internal_tasks_kid_id_fkey" FOREIGN KEY ("kid_id") REFERENCES "public"."kids"("id");



ALTER TABLE ONLY "public"."crm_lead_appointments"
    ADD CONSTRAINT "crm_lead_appointments_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") DEFERRABLE INITIALLY DEFERRED;



ALTER TABLE ONLY "public"."crm_lead_appointments"
    ADD CONSTRAINT "crm_lead_appointments_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "public"."crm_lead_calendars"("id");



ALTER TABLE ONLY "public"."crm_lead_appointments"
    ADD CONSTRAINT "crm_lead_appointments_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "public"."crm_threads"("id");



ALTER TABLE ONLY "public"."crm_lead_calendars"
    ADD CONSTRAINT "crm_lead_calendars_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."crm_locations"("location_id");



ALTER TABLE ONLY "public"."crm_lead_calendars"
    ADD CONSTRAINT "crm_lead_calendars_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."crm_lead_receipts"
    ADD CONSTRAINT "crm_lead_receipts_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "public"."crm_lead_appointments"("id");



ALTER TABLE ONLY "public"."crm_locations"
    ADD CONSTRAINT "crm_locations_callback_owner_fkey" FOREIGN KEY ("callback_owner") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."crm_locations"
    ADD CONSTRAINT "crm_locations_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id");



ALTER TABLE ONLY "public"."crm_locations"
    ADD CONSTRAINT "crm_locations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."crm_messaging_attempts"
    ADD CONSTRAINT "crm_messaging_attempts_location_id_channel_fkey" FOREIGN KEY ("location_id", "channel") REFERENCES "public"."crm_messaging_channels"("location_id", "channel");



ALTER TABLE ONLY "public"."crm_messaging_attempts"
    ADD CONSTRAINT "crm_messaging_attempts_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "public"."crm_threads"("id");



ALTER TABLE ONLY "public"."crm_messaging_channels"
    ADD CONSTRAINT "crm_messaging_channels_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."crm_locations"("location_id");



ALTER TABLE ONLY "public"."crm_messaging_channels"
    ADD CONSTRAINT "crm_messaging_channels_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."crm_messaging_test_recipients"
    ADD CONSTRAINT "crm_messaging_test_recipients_location_id_channel_fkey" FOREIGN KEY ("location_id", "channel") REFERENCES "public"."crm_messaging_channels"("location_id", "channel");



ALTER TABLE ONLY "public"."crm_messaging_test_recipients"
    ADD CONSTRAINT "crm_messaging_test_recipients_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "public"."crm_threads"("id");



ALTER TABLE ONLY "public"."crm_operators"
    ADD CONSTRAINT "crm_operators_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."crm_locations"("location_id");



ALTER TABLE ONLY "public"."crm_operators"
    ADD CONSTRAINT "crm_operators_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."crm_operators"
    ADD CONSTRAINT "crm_operators_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."crm_outbox"
    ADD CONSTRAINT "crm_outbox_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "public"."crm_threads"("id");



ALTER TABLE ONLY "public"."crm_pilot_attempts"
    ADD CONSTRAINT "crm_pilot_attempts_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."crm_locations"("location_id");



ALTER TABLE ONLY "public"."crm_pilot_attempts"
    ADD CONSTRAINT "crm_pilot_attempts_outbox_id_fkey" FOREIGN KEY ("outbox_id") REFERENCES "public"."crm_outbox"("id");



ALTER TABLE ONLY "public"."crm_pilot_config"
    ADD CONSTRAINT "crm_pilot_config_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."crm_locations"("location_id");



ALTER TABLE ONLY "public"."crm_pilot_config"
    ADD CONSTRAINT "crm_pilot_config_operator_id_fkey" FOREIGN KEY ("operator_id") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."crm_provider_events"
    ADD CONSTRAINT "crm_provider_events_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."crm_locations"("location_id");



ALTER TABLE ONLY "public"."crm_reminder_intents"
    ADD CONSTRAINT "crm_reminder_intents_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id");



ALTER TABLE ONLY "public"."crm_suite_records"
    ADD CONSTRAINT "crm_suite_records_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."crm_locations"("location_id");



ALTER TABLE ONLY "public"."crm_suite_records"
    ADD CONSTRAINT "crm_suite_records_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."crm_threads"
    ADD CONSTRAINT "crm_threads_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "public"."families"("id");



ALTER TABLE ONLY "public"."crm_threads"
    ADD CONSTRAINT "crm_threads_kid_id_fkey" FOREIGN KEY ("kid_id") REFERENCES "public"."kids"("id");



ALTER TABLE ONLY "public"."crm_threads"
    ADD CONSTRAINT "crm_threads_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."crm_locations"("location_id");



ALTER TABLE ONLY "public"."crm_threads"
    ADD CONSTRAINT "crm_threads_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."device_tokens"
    ADD CONSTRAINT "device_tokens_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."device_tokens"
    ADD CONSTRAINT "device_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."families"
    ADD CONSTRAINT "families_parent_user_id_fkey" FOREIGN KEY ("parent_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."families"
    ADD CONSTRAINT "families_primary_location_id_fkey" FOREIGN KEY ("primary_location_id") REFERENCES "public"."locations"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."families"
    ADD CONSTRAINT "families_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."family_waivers"
    ADD CONSTRAINT "family_waivers_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "public"."families"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."family_waivers"
    ADD CONSTRAINT "family_waivers_waiver_id_fkey" FOREIGN KEY ("waiver_id") REFERENCES "public"."waivers"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."hq_audit_log"
    ADD CONSTRAINT "hq_audit_log_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."hq_invites"
    ADD CONSTRAINT "hq_invites_claimed_by_user_id_fkey" FOREIGN KEY ("claimed_by_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."hq_invites"
    ADD CONSTRAINT "hq_invites_invited_by_fkey" FOREIGN KEY ("invited_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."kid_achievements"
    ADD CONSTRAINT "kid_achievements_achievement_id_fkey" FOREIGN KEY ("achievement_id") REFERENCES "public"."achievements"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."kid_achievements"
    ADD CONSTRAINT "kid_achievements_kid_id_fkey" FOREIGN KEY ("kid_id") REFERENCES "public"."kids"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."kid_achievements"
    ADD CONSTRAINT "kid_achievements_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."kid_capture_links"
    ADD CONSTRAINT "kid_capture_links_kid_id_fkey" FOREIGN KEY ("kid_id") REFERENCES "public"."kids"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."kid_capture_links"
    ADD CONSTRAINT "kid_capture_links_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."kid_referral_tracking"
    ADD CONSTRAINT "kid_referral_tracking_kid_id_fkey" FOREIGN KEY ("kid_id") REFERENCES "public"."kids"("id");



ALTER TABLE ONLY "public"."kid_referral_tracking"
    ADD CONSTRAINT "kid_referral_tracking_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."kid_referral_tracking"
    ADD CONSTRAINT "kid_referral_tracking_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."kid_review_tracking"
    ADD CONSTRAINT "kid_review_tracking_kid_id_fkey" FOREIGN KEY ("kid_id") REFERENCES "public"."kids"("id");



ALTER TABLE ONLY "public"."kid_review_tracking"
    ADD CONSTRAINT "kid_review_tracking_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."kid_review_tracking"
    ADD CONSTRAINT "kid_review_tracking_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."kid_swing_favorites"
    ADD CONSTRAINT "kid_swing_favorites_kid_id_fkey" FOREIGN KEY ("kid_id") REFERENCES "public"."kids"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."kid_swing_favorites"
    ADD CONSTRAINT "kid_swing_favorites_parent_user_id_fkey" FOREIGN KEY ("parent_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."kid_swing_favorites"
    ADD CONSTRAINT "kid_swing_favorites_swing_id_fkey" FOREIGN KEY ("swing_id") REFERENCES "public"."swings"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."kid_swing_favorites"
    ADD CONSTRAINT "kid_swing_favorites_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."kids"
    ADD CONSTRAINT "kids_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "public"."families"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."lesson_ratings"
    ADD CONSTRAINT "lesson_ratings_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id");



ALTER TABLE ONLY "public"."lesson_ratings"
    ADD CONSTRAINT "lesson_ratings_kid_id_fkey" FOREIGN KEY ("kid_id") REFERENCES "public"."kids"("id");



ALTER TABLE ONLY "public"."lesson_ratings"
    ADD CONSTRAINT "lesson_ratings_recorded_by_fkey" FOREIGN KEY ("recorded_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."lesson_ratings"
    ADD CONSTRAINT "lesson_ratings_submitted_coach_id_fkey" FOREIGN KEY ("submitted_coach_id") REFERENCES "public"."coaches"("id");



ALTER TABLE ONLY "public"."lesson_ratings"
    ADD CONSTRAINT "lesson_ratings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."locations"
    ADD CONSTRAINT "locations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."marketing_ad_account_links"
    ADD CONSTRAINT "marketing_ad_account_links_linked_by_fkey" FOREIGN KEY ("linked_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."marketing_ad_account_links"
    ADD CONSTRAINT "marketing_ad_account_links_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."membership_admin_events"
    ADD CONSTRAINT "membership_admin_events_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "public"."memberships"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."membership_admin_events"
    ADD CONSTRAINT "membership_admin_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."membership_billing_date_changes"
    ADD CONSTRAINT "membership_billing_date_changes_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "public"."memberships"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."membership_plans"
    ADD CONSTRAINT "membership_plans_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."membership_upgrade_requests"
    ADD CONSTRAINT "membership_upgrade_requests_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "public"."families"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."membership_upgrade_requests"
    ADD CONSTRAINT "membership_upgrade_requests_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "public"."memberships"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."membership_upgrade_requests"
    ADD CONSTRAINT "membership_upgrade_requests_requested_plan_id_fkey" FOREIGN KEY ("requested_plan_id") REFERENCES "public"."membership_plans"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."membership_upgrade_requests"
    ADD CONSTRAINT "membership_upgrade_requests_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."memberships"
    ADD CONSTRAINT "memberships_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "public"."families"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."memberships"
    ADD CONSTRAINT "memberships_kid_id_fkey" FOREIGN KEY ("kid_id") REFERENCES "public"."kids"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."memberships"
    ADD CONSTRAINT "memberships_staff_enrollment_request_id_fkey" FOREIGN KEY ("staff_enrollment_request_id") REFERENCES "public"."staff_enrollment_requests"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."memberships"
    ADD CONSTRAINT "memberships_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."notification_log"
    ADD CONSTRAINT "notification_log_kid_id_fkey" FOREIGN KEY ("kid_id") REFERENCES "public"."kids"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."notification_log"
    ADD CONSTRAINT "notification_log_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."notification_log"
    ADD CONSTRAINT "notification_log_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."orders"
    ADD CONSTRAINT "orders_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "public"."families"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."orders"
    ADD CONSTRAINT "orders_fulfilled_by_user_id_fkey" FOREIGN KEY ("fulfilled_by_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."orders"
    ADD CONSTRAINT "orders_kid_id_fkey" FOREIGN KEY ("kid_id") REFERENCES "public"."kids"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."orders"
    ADD CONSTRAINT "orders_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."orders"
    ADD CONSTRAINT "orders_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."owner_notifications"
    ADD CONSTRAINT "owner_notifications_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."payment_events"
    ADD CONSTRAINT "payment_events_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "public"."families"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."payment_events"
    ADD CONSTRAINT "payment_events_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "public"."memberships"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."payment_events"
    ADD CONSTRAINT "payment_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."personal_bests"
    ADD CONSTRAINT "personal_bests_kid_id_fkey" FOREIGN KEY ("kid_id") REFERENCES "public"."kids"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."personal_bests"
    ADD CONSTRAINT "personal_bests_swing_id_fkey" FOREIGN KEY ("swing_id") REFERENCES "public"."swings"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."personal_bests"
    ADD CONSTRAINT "personal_bests_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."platform_init"
    ADD CONSTRAINT "platform_init_initialized_by_user_id_fkey" FOREIGN KEY ("initialized_by_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."points_ledger"
    ADD CONSTRAINT "points_ledger_kid_id_fkey" FOREIGN KEY ("kid_id") REFERENCES "public"."kids"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."points_ledger"
    ADD CONSTRAINT "points_ledger_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."private_lesson_notes"
    ADD CONSTRAINT "private_lesson_notes_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id");



ALTER TABLE ONLY "public"."private_lesson_notes"
    ADD CONSTRAINT "private_lesson_notes_kid_id_fkey" FOREIGN KEY ("kid_id") REFERENCES "public"."kids"("id");



ALTER TABLE ONLY "public"."private_lesson_notes"
    ADD CONSTRAINT "private_lesson_notes_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id");



ALTER TABLE ONLY "public"."private_lesson_notes"
    ADD CONSTRAINT "private_lesson_notes_recorded_by_fkey" FOREIGN KEY ("recorded_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."private_lesson_notes"
    ADD CONSTRAINT "private_lesson_notes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."products"
    ADD CONSTRAINT "products_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."promo_codes"
    ADD CONSTRAINT "promo_codes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."retention_coverage"
    ADD CONSTRAINT "retention_coverage_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."retention_membership_history"
    ADD CONSTRAINT "retention_membership_history_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."retention_policies"
    ADD CONSTRAINT "retention_policies_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."retention_reporting_locations"
    ADD CONSTRAINT "retention_reporting_locations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."retention_segment_history"
    ADD CONSTRAINT "retention_segment_history_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."scheduled_charges"
    ADD CONSTRAINT "scheduled_charges_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "public"."families"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."scheduled_charges"
    ADD CONSTRAINT "scheduled_charges_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "public"."memberships"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."scheduled_charges"
    ADD CONSTRAINT "scheduled_charges_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."scheduling_capacity_history"
    ADD CONSTRAINT "scheduling_capacity_history_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."scheduling_capacity_history"
    ADD CONSTRAINT "scheduling_capacity_history_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id");



ALTER TABLE ONLY "public"."scheduling_capacity_history"
    ADD CONSTRAINT "scheduling_capacity_history_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."scheduling_capacity_overrides"
    ADD CONSTRAINT "scheduling_capacity_overrides_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id");



ALTER TABLE ONLY "public"."scheduling_capacity_overrides"
    ADD CONSTRAINT "scheduling_capacity_overrides_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."scheduling_capacity_overrides"
    ADD CONSTRAINT "scheduling_capacity_overrides_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."scheduling_location_rules"
    ADD CONSTRAINT "scheduling_location_rules_approved_by_fkey" FOREIGN KEY ("approved_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."scheduling_location_rules"
    ADD CONSTRAINT "scheduling_location_rules_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."scheduling_location_rules"
    ADD CONSTRAINT "scheduling_location_rules_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."scheduling_override_history"
    ADD CONSTRAINT "scheduling_override_history_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."scheduling_override_history"
    ADD CONSTRAINT "scheduling_override_history_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id");



ALTER TABLE ONLY "public"."scheduling_override_history"
    ADD CONSTRAINT "scheduling_override_history_override_id_fkey" FOREIGN KEY ("override_id") REFERENCES "public"."scheduling_capacity_overrides"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."scheduling_override_history"
    ADD CONSTRAINT "scheduling_override_history_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."scheduling_resource_history"
    ADD CONSTRAINT "scheduling_resource_history_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."scheduling_resource_history"
    ADD CONSTRAINT "scheduling_resource_history_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id");



ALTER TABLE ONLY "public"."scheduling_resource_history"
    ADD CONSTRAINT "scheduling_resource_history_resource_id_fkey" FOREIGN KEY ("resource_id") REFERENCES "public"."scheduling_resources"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."scheduling_resource_history"
    ADD CONSTRAINT "scheduling_resource_history_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."scheduling_resources"
    ADD CONSTRAINT "scheduling_resources_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id");



ALTER TABLE ONLY "public"."scheduling_resources"
    ADD CONSTRAINT "scheduling_resources_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."self_reported_games"
    ADD CONSTRAINT "self_reported_games_kid_id_fkey" FOREIGN KEY ("kid_id") REFERENCES "public"."kids"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."self_reported_games"
    ADD CONSTRAINT "self_reported_games_recorded_by_fkey" FOREIGN KEY ("recorded_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."self_reported_games"
    ADD CONSTRAINT "self_reported_games_reported_by_fkey" FOREIGN KEY ("reported_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."self_reported_games"
    ADD CONSTRAINT "self_reported_games_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."session_types"
    ADD CONSTRAINT "session_types_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."sessions"
    ADD CONSTRAINT "sessions_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."sessions"
    ADD CONSTRAINT "sessions_coach_id_fkey" FOREIGN KEY ("coach_id") REFERENCES "public"."coaches"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."sessions"
    ADD CONSTRAINT "sessions_kid_id_fkey" FOREIGN KEY ("kid_id") REFERENCES "public"."kids"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."sessions"
    ADD CONSTRAINT "sessions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."staff_enrollment_requests"
    ADD CONSTRAINT "staff_enrollment_requests_staff_user_id_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."staff_enrollment_requests"
    ADD CONSTRAINT "staff_enrollment_requests_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."staff_locations"
    ADD CONSTRAINT "staff_locations_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."staff_locations"
    ADD CONSTRAINT "staff_locations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."staff_locations"
    ADD CONSTRAINT "staff_locations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."super_admins"
    ADD CONSTRAINT "super_admins_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."swings"
    ADD CONSTRAINT "swings_kid_id_fkey" FOREIGN KEY ("kid_id") REFERENCES "public"."kids"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."swings"
    ADD CONSTRAINT "swings_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."swings"
    ADD CONSTRAINT "swings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."tenant_config"
    ADD CONSTRAINT "tenant_config_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."tenant_settings"
    ADD CONSTRAINT "tenant_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."training_assets"
    ADD CONSTRAINT "training_assets_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."training_assets"
    ADD CONSTRAINT "training_assets_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."training_assignments"
    ADD CONSTRAINT "training_assignments_assigned_by_fkey" FOREIGN KEY ("assigned_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."training_assignments"
    ADD CONSTRAINT "training_assignments_course_id_version_fkey" FOREIGN KEY ("course_id", "version") REFERENCES "public"."training_revisions"("course_id", "version");



ALTER TABLE ONLY "public"."training_assignments"
    ADD CONSTRAINT "training_assignments_path_id_fkey" FOREIGN KEY ("path_id") REFERENCES "public"."training_paths"("id");



ALTER TABLE ONLY "public"."training_assignments"
    ADD CONSTRAINT "training_assignments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."training_assignments"
    ADD CONSTRAINT "training_assignments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."training_attempts"
    ADD CONSTRAINT "training_attempts_assignment_id_fkey" FOREIGN KEY ("assignment_id") REFERENCES "public"."training_assignments"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."training_audit"
    ADD CONSTRAINT "training_audit_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."training_audit"
    ADD CONSTRAINT "training_audit_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."training_courses"
    ADD CONSTRAINT "training_courses_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."training_courses"
    ADD CONSTRAINT "training_courses_import_batch_id_fkey" FOREIGN KEY ("import_batch_id") REFERENCES "public"."training_import_batches"("id");



ALTER TABLE ONLY "public"."training_courses"
    ADD CONSTRAINT "training_courses_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."training_history"
    ADD CONSTRAINT "training_history_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "public"."training_import_batches"("id");



ALTER TABLE ONLY "public"."training_history"
    ADD CONSTRAINT "training_history_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."training_import_batches"
    ADD CONSTRAINT "training_import_batches_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."training_import_batches"
    ADD CONSTRAINT "training_import_batches_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."training_paths"
    ADD CONSTRAINT "training_paths_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."training_progress"
    ADD CONSTRAINT "training_progress_assignment_id_fkey" FOREIGN KEY ("assignment_id") REFERENCES "public"."training_assignments"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."training_progress"
    ADD CONSTRAINT "training_progress_signed_off_by_fkey" FOREIGN KEY ("signed_off_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."training_revisions"
    ADD CONSTRAINT "training_revisions_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."training_courses"("id");



ALTER TABLE ONLY "public"."training_revisions"
    ADD CONSTRAINT "training_revisions_published_by_fkey" FOREIGN KEY ("published_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."training_rules"
    ADD CONSTRAINT "training_rules_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."training_courses"("id");



ALTER TABLE ONLY "public"."training_rules"
    ADD CONSTRAINT "training_rules_path_id_fkey" FOREIGN KEY ("path_id") REFERENCES "public"."training_paths"("id");



ALTER TABLE ONLY "public"."training_rules"
    ADD CONSTRAINT "training_rules_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id");



ALTER TABLE ONLY "public"."training_video_views"
    ADD CONSTRAINT "training_video_views_kid_id_fkey" FOREIGN KEY ("kid_id") REFERENCES "public"."kids"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."training_video_views"
    ADD CONSTRAINT "training_video_views_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."training_video_views"
    ADD CONSTRAINT "training_video_views_training_video_id_fkey" FOREIGN KEY ("training_video_id") REFERENCES "public"."training_videos"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."training_videos"
    ADD CONSTRAINT "training_videos_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."training_videos"
    ADD CONSTRAINT "training_videos_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."videos"
    ADD CONSTRAINT "videos_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."videos"
    ADD CONSTRAINT "videos_uploaded_by_user_id_fkey" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."waivers"
    ADD CONSTRAINT "waivers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;



ALTER TABLE "auth"."audit_log_entries" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "auth"."flow_state" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "auth"."identities" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "auth"."instances" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "auth"."mfa_amr_claims" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "auth"."mfa_challenges" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "auth"."mfa_factors" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "auth"."one_time_tokens" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "auth"."refresh_tokens" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "auth"."saml_providers" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "auth"."saml_relay_states" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "auth"."schema_migrations" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "auth"."sessions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "auth"."sso_domains" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "auth"."sso_providers" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "auth"."users" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."achievements" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "achievements_select_all" ON "public"."achievements" FOR SELECT TO "authenticated" USING (true);



CREATE POLICY "admins_all_plans" ON "public"."membership_plans" USING (((("auth"."jwt"() ->> 'app_role'::"text") = ANY (ARRAY['admin'::"text", 'owner'::"text"])) AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"))) WITH CHECK (((("auth"."jwt"() ->> 'app_role'::"text") = ANY (ARRAY['admin'::"text", 'owner'::"text"])) AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")));



CREATE POLICY "admins_all_upgrade_requests" ON "public"."membership_upgrade_requests" USING (((("auth"."jwt"() ->> 'app_role'::"text") = ANY (ARRAY['admin'::"text", 'owner'::"text"])) AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"))) WITH CHECK (((("auth"."jwt"() ->> 'app_role'::"text") = ANY (ARRAY['admin'::"text", 'owner'::"text"])) AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")));



ALTER TABLE "public"."agent_auth_codes" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agent_clients" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agent_grants" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agent_operations" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agent_tokens" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "anon can read locations" ON "public"."locations" FOR SELECT TO "anon" USING (true);



CREATE POLICY "anon can read tenants" ON "public"."tenants" FOR SELECT TO "anon" USING (true);



ALTER TABLE "public"."assignments" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "assignments_insert_own_coach" ON "public"."assignments" FOR INSERT TO "authenticated" WITH CHECK ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("coach_user_id" = "auth"."uid"()) AND (("auth"."jwt"() ->> 'app_role'::"text") = ANY (ARRAY['coach'::"text", 'admin'::"text", 'owner'::"text", 'super_admin'::"text"])) AND (EXISTS ( SELECT 1
   FROM ("public"."kids" "k"
     JOIN "public"."families" "f" ON (("f"."id" = "k"."family_id")))
  WHERE (("k"."id" = "assignments"."kid_id") AND ("f"."id" = "assignments"."family_id") AND ("f"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")))) AND (("drill_video_id" IS NULL) OR "public"."_video_in_tenant"("drill_video_id", (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"))));



CREATE POLICY "assignments_owner_select" ON "public"."assignments" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text")));



CREATE POLICY "assignments_select_coach" ON "public"."assignments" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = 'coach'::"text")));



CREATE POLICY "assignments_select_own_family" ON "public"."assignments" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (EXISTS ( SELECT 1
   FROM "public"."families" "f"
  WHERE (("f"."id" = "assignments"."family_id") AND ("f"."parent_user_id" = "auth"."uid"()) AND ("f"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"))))));



ALTER TABLE "public"."assistant_interactions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."assistant_knowledge" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."booking_creation_requests" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."booking_friend_requests" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."booking_instructor_history" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."booking_reminder_log" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."booking_series" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."booking_series_occurrences" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."booking_waitlist" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."bookings" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "bookings_admin_select_staff_locations" ON "public"."bookings" FOR SELECT TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = 'admin'::"text") AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("location_id" IN ( SELECT "sl"."location_id"
   FROM "public"."staff_locations" "sl"
  WHERE ("sl"."user_id" = "auth"."uid"())))));



CREATE POLICY "bookings_admin_update_staff_locations" ON "public"."bookings" FOR UPDATE TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = 'admin'::"text") AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("location_id" IN ( SELECT "sl"."location_id"
   FROM "public"."staff_locations" "sl"
  WHERE ("sl"."user_id" = "auth"."uid"()))))) WITH CHECK (((("auth"."jwt"() ->> 'app_role'::"text") = 'admin'::"text") AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("location_id" IN ( SELECT "sl"."location_id"
   FROM "public"."staff_locations" "sl"
  WHERE ("sl"."user_id" = "auth"."uid"())))));



CREATE POLICY "bookings_coach_update_own" ON "public"."bookings" FOR UPDATE TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = 'coach'::"text") AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("coach_id" IN ( SELECT "coaches"."id"
   FROM "public"."coaches"
  WHERE ("coaches"."user_id" = "auth"."uid"()))))) WITH CHECK (((("auth"."jwt"() ->> 'app_role'::"text") = 'coach'::"text") AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("coach_id" IN ( SELECT "coaches"."id"
   FROM "public"."coaches"
  WHERE ("coaches"."user_id" = "auth"."uid"())))));



CREATE POLICY "bookings_delete_own_family" ON "public"."bookings" FOR DELETE TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("kid_id" IN ( SELECT "k"."id"
   FROM ("public"."kids" "k"
     JOIN "public"."families" "f" ON (("f"."id" = "k"."family_id")))
  WHERE ("f"."parent_user_id" = "auth"."uid"())))));



CREATE POLICY "bookings_insert_own_family" ON "public"."bookings" FOR INSERT TO "authenticated" WITH CHECK ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("kid_id" IN ( SELECT "k"."id"
   FROM ("public"."kids" "k"
     JOIN "public"."families" "f" ON (("f"."id" = "k"."family_id")))
  WHERE ("f"."parent_user_id" = "auth"."uid"()))) AND (EXISTS ( SELECT 1
   FROM "public"."coaches" "c"
  WHERE (("c"."id" = "bookings"."coach_id") AND ("c"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")))) AND (EXISTS ( SELECT 1
   FROM "public"."locations" "l"
  WHERE (("l"."id" = "bookings"."location_id") AND ("l"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")))) AND (EXISTS ( SELECT 1
   FROM "public"."session_types" "st"
  WHERE (("st"."id" = "bookings"."session_type_id") AND ("st"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"))))));



CREATE POLICY "bookings_owner_select" ON "public"."bookings" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text")));



CREATE POLICY "bookings_owner_update" ON "public"."bookings" FOR UPDATE TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text") AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"))) WITH CHECK (((("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text") AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")));



CREATE POLICY "bookings_select_coach" ON "public"."bookings" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = 'coach'::"text") AND ("coach_id" IN ( SELECT "coaches"."id"
   FROM "public"."coaches"
  WHERE ("coaches"."user_id" = "auth"."uid"())))));



CREATE POLICY "bookings_select_own_family" ON "public"."bookings" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("kid_id" IN ( SELECT "k"."id"
   FROM ("public"."kids" "k"
     JOIN "public"."families" "f" ON (("f"."id" = "k"."family_id")))
  WHERE ("f"."parent_user_id" = "auth"."uid"())))));



CREATE POLICY "bookings_select_staff_coach" ON "public"."bookings" FOR SELECT TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = 'coach'::"text") AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("public"."get_my_coach_preset"() = 'staff'::"text")));



CREATE POLICY "bookings_select_unassigned_instructor" ON "public"."bookings" FOR SELECT TO "authenticated" USING ((("coach_id" IS NULL) AND "public"."can_manage_booking_location"("tenant_id", "location_id")));



CREATE POLICY "bookings_update_own_family" ON "public"."bookings" FOR UPDATE TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("kid_id" IN ( SELECT "k"."id"
   FROM ("public"."kids" "k"
     JOIN "public"."families" "f" ON (("f"."id" = "k"."family_id")))
  WHERE ("f"."parent_user_id" = "auth"."uid"()))))) WITH CHECK ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("kid_id" IN ( SELECT "k"."id"
   FROM ("public"."kids" "k"
     JOIN "public"."families" "f" ON (("f"."id" = "k"."family_id")))
  WHERE ("f"."parent_user_id" = "auth"."uid"()))) AND (EXISTS ( SELECT 1
   FROM "public"."coaches" "c"
  WHERE (("c"."id" = "bookings"."coach_id") AND ("c"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")))) AND (EXISTS ( SELECT 1
   FROM "public"."locations" "l"
  WHERE (("l"."id" = "bookings"."location_id") AND ("l"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")))) AND (EXISTS ( SELECT 1
   FROM "public"."session_types" "st"
  WHERE (("st"."id" = "bookings"."session_type_id") AND ("st"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"))))));



CREATE POLICY "bw_select_admin" ON "public"."booking_waitlist" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = ANY (ARRAY['admin'::"text", 'super_admin'::"text", 'coach'::"text"]))));



CREATE POLICY "bw_select_own_family" ON "public"."booking_waitlist" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("family_id" IN ( SELECT "families"."id"
   FROM "public"."families"
  WHERE ("families"."parent_user_id" = "auth"."uid"())))));



CREATE POLICY "camp_days_staff_read" ON "public"."camp_event_days" FOR SELECT TO "authenticated" USING ("public"."can_manage_booking_location"("tenant_id", "location_id"));



ALTER TABLE "public"."camp_draft_receipts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."camp_enrollments" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "camp_enrollments_staff_read" ON "public"."camp_enrollments" FOR SELECT TO "authenticated" USING ("public"."can_manage_booking_location"("tenant_id", "location_id"));



ALTER TABLE "public"."camp_event_days" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."camp_events" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "camp_events_staff_read" ON "public"."camp_events" FOR SELECT TO "authenticated" USING ("public"."can_manage_booking_location"("tenant_id", "location_id"));



ALTER TABLE "public"."camp_purchase_confirmations" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."camp_roster_entries" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "camp_roster_staff_read" ON "public"."camp_roster_entries" FOR SELECT TO "authenticated" USING ("public"."can_manage_booking_location"("tenant_id", "location_id"));



CREATE POLICY "capacity_history_read" ON "public"."scheduling_capacity_history" FOR SELECT TO "authenticated" USING ("public"."can_manage_booking_location"("tenant_id", "location_id"));



ALTER TABLE "public"."coach_availability" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "coach_availability_owner_select" ON "public"."coach_availability" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text")));



CREATE POLICY "coach_availability_select_tenant" ON "public"."coach_availability" FOR SELECT TO "authenticated" USING (("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"));



ALTER TABLE "public"."coach_locations" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "coach_locations_admin_select" ON "public"."coach_locations" FOR SELECT TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = 'admin'::"text") AND ("location_id" IN ( SELECT "locations"."id"
   FROM "public"."locations"
  WHERE ("locations"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")))));



CREATE POLICY "coach_locations_owner_manage" ON "public"."coach_locations" TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = ANY (ARRAY['owner'::"text", 'admin'::"text"])) AND ("location_id" IN ( SELECT "locations"."id"
   FROM "public"."locations"
  WHERE ("locations"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"))))) WITH CHECK (((("auth"."jwt"() ->> 'app_role'::"text") = ANY (ARRAY['owner'::"text", 'admin'::"text"])) AND ("location_id" IN ( SELECT "locations"."id"
   FROM "public"."locations"
  WHERE ("locations"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")))));



CREATE POLICY "coach_locations_owner_select" ON "public"."coach_locations" FOR SELECT TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text") AND ("location_id" IN ( SELECT "locations"."id"
   FROM "public"."locations"
  WHERE ("locations"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")))));



CREATE POLICY "coach_locations_select_own" ON "public"."coach_locations" FOR SELECT TO "authenticated" USING (("coach_id" = "public"."get_my_coach_id"()));



CREATE POLICY "coach_locations_select_parent" ON "public"."coach_locations" FOR SELECT TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = 'parent'::"text") AND ("location_id" IN ( SELECT "locations"."id"
   FROM "public"."locations"
  WHERE ("locations"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")))));



ALTER TABLE "public"."coach_messages" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "coach_messages_insert_own_coach" ON "public"."coach_messages" FOR INSERT TO "authenticated" WITH CHECK ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("sender_user_id" = "auth"."uid"()) AND (("auth"."jwt"() ->> 'app_role'::"text") = ANY (ARRAY['coach'::"text", 'admin'::"text", 'owner'::"text", 'super_admin'::"text"])) AND (EXISTS ( SELECT 1
   FROM ("public"."kids" "k"
     JOIN "public"."families" "f" ON (("f"."id" = "k"."family_id")))
  WHERE (("k"."id" = "coach_messages"."recipient_kid_id") AND ("f"."id" = "coach_messages"."recipient_family_id") AND ("f"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")))) AND (("video_id" IS NULL) OR "public"."_video_in_tenant"("video_id", (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"))));



COMMENT ON POLICY "coach_messages_insert_own_coach" ON "public"."coach_messages" IS 'Cross-tenant FK smuggling defense (same pattern as 20260505081000).
The kid+family sub-select verifies recipient_kid_id+recipient_family_id form
a real pair and pins f.tenant_id to the JWT tenant.
The video check uses public._video_in_tenant() (SECURITY DEFINER, from
20260507233000) to break the videos<->coach_messages RLS cycle (42P17).
Do NOT replace _video_in_tenant() with a raw EXISTS on public.videos — that
reintroduces the cycle (see 20260614000002).
Widened from app_role=''coach'' to include admin/owner/super_admin (20260614000001).';



CREATE POLICY "coach_messages_insert_own_parent" ON "public"."coach_messages" FOR INSERT TO "authenticated" WITH CHECK ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("sender_user_id" = "auth"."uid"()) AND (("auth"."jwt"() ->> 'app_role'::"text") = 'parent'::"text") AND (EXISTS ( SELECT 1
   FROM ("public"."kids" "k"
     JOIN "public"."families" "f" ON (("f"."id" = "k"."family_id")))
  WHERE (("k"."id" = "coach_messages"."recipient_kid_id") AND ("f"."id" = "coach_messages"."recipient_family_id") AND ("f"."parent_user_id" = "auth"."uid"()) AND ("f"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")))) AND ("recipient_coach_user_id" IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM "public"."coaches" "c"
  WHERE (("c"."user_id" = "coach_messages"."recipient_coach_user_id") AND ("c"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")))) AND (("video_id" IS NULL) OR "public"."_video_is_parent_upload"("video_id", (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid", "auth"."uid"()))));



COMMENT ON POLICY "coach_messages_insert_own_parent" ON "public"."coach_messages" IS 'v0.7 task #120 — parent can INSERT a row addressed to one of their own kids. If a video is attached it must be the parent''s own parent_to_coach upload in the same tenant. Uses _video_is_parent_upload (SECURITY DEFINER) to break the videos<->coach_messages RLS cycle (fixed in 20260514000012; same pattern as coaches in 20260507233000).';



CREATE POLICY "coach_messages_select_own_coach" ON "public"."coach_messages" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("sender_user_id" = "auth"."uid"()) AND (("auth"."jwt"() ->> 'app_role'::"text") = 'coach'::"text")));



CREATE POLICY "coach_messages_select_parent_sender" ON "public"."coach_messages" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("sender_user_id" = "auth"."uid"()) AND (("auth"."jwt"() ->> 'app_role'::"text") = 'parent'::"text")));



CREATE POLICY "coach_messages_select_recipient_coach" ON "public"."coach_messages" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = 'coach'::"text") AND ("recipient_coach_user_id" = "auth"."uid"())));



CREATE POLICY "coach_messages_select_recipient_parent" ON "public"."coach_messages" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("recipient_family_id" IN ( SELECT "families"."id"
   FROM "public"."families"
  WHERE ("families"."parent_user_id" = "auth"."uid"())))));



CREATE POLICY "coach_messages_update_coach_recipient" ON "public"."coach_messages" FOR UPDATE TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = 'coach'::"text") AND ("recipient_coach_user_id" = "auth"."uid"()))) WITH CHECK ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = 'coach'::"text") AND ("recipient_coach_user_id" = "auth"."uid"())));



CREATE POLICY "coach_messages_update_recipient_parent" ON "public"."coach_messages" FOR UPDATE TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("recipient_family_id" IN ( SELECT "families"."id"
   FROM "public"."families"
  WHERE ("families"."parent_user_id" = "auth"."uid"()))))) WITH CHECK ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("recipient_family_id" IN ( SELECT "families"."id"
   FROM "public"."families"
  WHERE ("families"."parent_user_id" = "auth"."uid"())))));



ALTER TABLE "public"."coaches" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "coaches_admin_select_staff_locations" ON "public"."coaches" FOR SELECT TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = 'admin'::"text") AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("id" IN ( SELECT "cl"."coach_id"
   FROM "public"."coach_locations" "cl"
  WHERE ("cl"."location_id" IN ( SELECT "sl"."location_id"
           FROM "public"."staff_locations" "sl"
          WHERE ("sl"."user_id" = "auth"."uid"())))))));



CREATE POLICY "coaches_owner_admin_update" ON "public"."coaches" FOR UPDATE TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = ANY (ARRAY['owner'::"text", 'admin'::"text"])) AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"))) WITH CHECK (((("auth"."jwt"() ->> 'app_role'::"text") = ANY (ARRAY['owner'::"text", 'admin'::"text"])) AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")));



CREATE POLICY "coaches_owner_select" ON "public"."coaches" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text")));



CREATE POLICY "coaches_select_active_in_tenant" ON "public"."coaches" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("is_active" = true) AND (("auth"."jwt"() ->> 'app_role'::"text") = ANY (ARRAY['parent'::"text", 'coach'::"text"]))));



CREATE POLICY "coaches_select_super_admin" ON "public"."coaches" FOR SELECT TO "authenticated" USING ((("auth"."jwt"() ->> 'app_role'::"text") = 'super_admin'::"text"));



CREATE POLICY "coaches_update_own" ON "public"."coaches" FOR UPDATE TO "authenticated" USING ((("user_id" = "auth"."uid"()) AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"))) WITH CHECK ((("user_id" = "auth"."uid"()) AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")));



ALTER TABLE "public"."coaching_audit" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."coaching_measurements" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."coaching_write_receipts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_actions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_activity" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_channel_connection_leases" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_channel_connections" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_channel_diagnostics" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "crm_contact_list_read" ON "public"."crm_contact_lists" FOR SELECT TO "authenticated" USING (((("user_id" = "auth"."uid"()) OR ("scope" = 'location'::"text")) AND "public"."crm_can_access"("tenant_id", "location_id")));



ALTER TABLE "public"."crm_contact_lists" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_contact_profiles" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_evaluation_openings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_evaluation_services" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_google_mailboxes" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_google_oauth_states" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_google_send_attempts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_ingress_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_internal_tasks" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_lead_appointments" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_lead_booking_limits" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_lead_calendars" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_lead_receipts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_locations" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_messaging_actions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_messaging_attempts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_messaging_channels" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_messaging_receipts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_messaging_test_recipients" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "crm_operator_self" ON "public"."crm_operators" FOR SELECT TO "authenticated" USING ((("user_id" = "auth"."uid"()) AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")));



ALTER TABLE "public"."crm_operators" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_outbox" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_pilot_attempts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_pilot_config" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_provider_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_reminder_intents" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "crm_staff_read" ON "public"."crm_actions" FOR SELECT TO "authenticated" USING ("public"."crm_can_access"("tenant_id", "location_id"));



CREATE POLICY "crm_staff_read" ON "public"."crm_activity" FOR SELECT TO "authenticated" USING ("public"."crm_can_access"("tenant_id", "location_id"));



CREATE POLICY "crm_staff_read" ON "public"."crm_evaluation_openings" FOR SELECT TO "authenticated" USING ("public"."crm_can_access"("tenant_id", "location_id"));



CREATE POLICY "crm_staff_read" ON "public"."crm_evaluation_services" FOR SELECT TO "authenticated" USING ("public"."crm_can_access"("tenant_id", "location_id"));



CREATE POLICY "crm_staff_read" ON "public"."crm_outbox" FOR SELECT TO "authenticated" USING ("public"."crm_can_access"("tenant_id", "location_id"));



CREATE POLICY "crm_staff_read" ON "public"."crm_provider_events" FOR SELECT TO "authenticated" USING ("public"."crm_can_access"("tenant_id", "location_id"));



CREATE POLICY "crm_staff_read" ON "public"."crm_threads" FOR SELECT TO "authenticated" USING ("public"."crm_can_access"("tenant_id", "location_id"));



CREATE POLICY "crm_suite_read" ON "public"."crm_suite_records" FOR SELECT TO "authenticated" USING (("public"."crm_can_access"("tenant_id", "location_id") OR (("kind" = ANY (ARRAY['template'::"text", 'proposal'::"text"])) AND "public"."crm_suite_corporate"("location_id"))));



ALTER TABLE "public"."crm_suite_records" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."crm_threads" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."device_tokens" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "device_tokens_delete_own" ON "public"."device_tokens" FOR DELETE TO "authenticated" USING ((("user_id" = "auth"."uid"()) AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")));



CREATE POLICY "device_tokens_insert_own" ON "public"."device_tokens" FOR INSERT TO "authenticated" WITH CHECK ((("user_id" = "auth"."uid"()) AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")));



CREATE POLICY "device_tokens_select_own" ON "public"."device_tokens" FOR SELECT TO "authenticated" USING ((("user_id" = "auth"."uid"()) AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")));



CREATE POLICY "device_tokens_update_own" ON "public"."device_tokens" FOR UPDATE TO "authenticated" USING ((("user_id" = "auth"."uid"()) AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"))) WITH CHECK ((("user_id" = "auth"."uid"()) AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")));



ALTER TABLE "public"."families" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "families_admin_select_staff_locations" ON "public"."families" FOR SELECT TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = 'admin'::"text") AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("primary_location_id" IN ( SELECT "sl"."location_id"
   FROM "public"."staff_locations" "sl"
  WHERE ("sl"."user_id" = "auth"."uid"())))));



CREATE POLICY "families_owner_select" ON "public"."families" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text")));



CREATE POLICY "families_select_coach_stub" ON "public"."families" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = 'coach'::"text")));



CREATE POLICY "families_select_own" ON "public"."families" FOR SELECT TO "authenticated" USING (("parent_user_id" = "auth"."uid"()));



CREATE POLICY "families_select_super_admin" ON "public"."families" FOR SELECT TO "authenticated" USING ((("auth"."jwt"() ->> 'app_role'::"text") = 'super_admin'::"text"));



CREATE POLICY "families_staff_role_tenant_select" ON "public"."families" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = ANY (ARRAY['admin'::"text", 'owner'::"text", 'super_admin'::"text"]))));



CREATE POLICY "families_update_own" ON "public"."families" FOR UPDATE TO "authenticated" USING ((("parent_user_id" = "auth"."uid"()) AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"))) WITH CHECK ((("parent_user_id" = "auth"."uid"()) AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")));



ALTER TABLE "public"."family_waivers" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "family_waivers_no_direct_insert" ON "public"."family_waivers" FOR INSERT TO "authenticated" WITH CHECK (false);



CREATE POLICY "family_waivers_select_own" ON "public"."family_waivers" FOR SELECT TO "authenticated" USING (("family_id" IN ( SELECT "families"."id"
   FROM "public"."families"
  WHERE ("families"."parent_user_id" = "auth"."uid"()))));



ALTER TABLE "public"."hq_audit_log" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "hq_audit_log_select_super_admin" ON "public"."hq_audit_log" FOR SELECT TO "authenticated" USING ((("auth"."jwt"() ->> 'app_role'::"text") = 'super_admin'::"text"));



ALTER TABLE "public"."hq_invites" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "hq_invites_select_super_admin" ON "public"."hq_invites" FOR SELECT TO "authenticated" USING ((("auth"."jwt"() ->> 'app_role'::"text") = 'super_admin'::"text"));



CREATE POLICY "instructor_history_staff_read" ON "public"."booking_instructor_history" FOR SELECT TO "authenticated" USING ("public"."can_manage_booking_location"("tenant_id", "location_id"));



CREATE POLICY "internal_tasks_staff_read" ON "public"."crm_internal_tasks" FOR SELECT TO "authenticated" USING ("public"."crm_can_access"("tenant_id", "location_id"));



ALTER TABLE "public"."kid_achievements" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "kid_achievements_select_own_family" ON "public"."kid_achievements" FOR SELECT TO "authenticated" USING (("kid_id" IN ( SELECT "k"."id"
   FROM ("public"."kids" "k"
     JOIN "public"."families" "f" ON (("f"."id" = "k"."family_id")))
  WHERE ("f"."parent_user_id" = "auth"."uid"()))));



CREATE POLICY "kid_achievements_select_tenant_staff" ON "public"."kid_achievements" FOR SELECT TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = ANY (ARRAY['coach'::"text", 'admin'::"text"])) AND ("tenant_id" = (NULLIF(("auth"."jwt"() ->> 'tenant_id'::"text"), ''::"text"))::"uuid")));



ALTER TABLE "public"."kid_capture_links" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "kid_capture_links_select_coach" ON "public"."kid_capture_links" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = 'coach'::"text")));



CREATE POLICY "kid_capture_links_select_own_family" ON "public"."kid_capture_links" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("kid_id" IN ( SELECT "k"."id"
   FROM ("public"."kids" "k"
     JOIN "public"."families" "f" ON (("f"."id" = "k"."family_id")))
  WHERE (("f"."parent_user_id" = "auth"."uid"()) AND ("f"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"))))));



ALTER TABLE "public"."kid_referral_tracking" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."kid_review_tracking" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."kid_swing_favorites" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "kid_swing_favorites_delete_own" ON "public"."kid_swing_favorites" FOR DELETE TO "authenticated" USING ((("parent_user_id" = "auth"."uid"()) AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")));



CREATE POLICY "kid_swing_favorites_insert_own" ON "public"."kid_swing_favorites" FOR INSERT TO "authenticated" WITH CHECK ((("parent_user_id" = "auth"."uid"()) AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("kid_id" IN ( SELECT "k"."id"
   FROM ("public"."kids" "k"
     JOIN "public"."families" "f" ON (("f"."id" = "k"."family_id")))
  WHERE (("f"."parent_user_id" = "auth"."uid"()) AND ("f"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")))) AND ("swing_id" IN ( SELECT "s"."id"
   FROM "public"."swings" "s"
  WHERE (("s"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("s"."kid_id" IN ( SELECT "k"."id"
           FROM ("public"."kids" "k"
             JOIN "public"."families" "f" ON (("f"."id" = "k"."family_id")))
          WHERE (("f"."parent_user_id" = "auth"."uid"()) AND ("f"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")))))))));



CREATE POLICY "kid_swing_favorites_select_own" ON "public"."kid_swing_favorites" FOR SELECT TO "authenticated" USING ((("parent_user_id" = "auth"."uid"()) AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")));



ALTER TABLE "public"."kids" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "kids_delete_own_family" ON "public"."kids" FOR DELETE TO "authenticated" USING (("family_id" IN ( SELECT "families"."id"
   FROM "public"."families"
  WHERE ("families"."parent_user_id" = "auth"."uid"()))));



CREATE POLICY "kids_insert_own_family" ON "public"."kids" FOR INSERT TO "authenticated" WITH CHECK (("family_id" IN ( SELECT "f"."id"
   FROM "public"."families" "f"
  WHERE (("f"."parent_user_id" = "auth"."uid"()) AND ("f"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")))));



COMMENT ON POLICY "kids_insert_own_family" ON "public"."kids" IS 'Defence-in-depth tenant pin (task #86, 2026-05-08). The
families sub-select pins f.tenant_id to the caller''s JWT tenant
in addition to the original parent_user_id ownership check, so a
kids row literally cannot be inserted under a family belonging to
a different tenant — even if some other code path were to leak a
stale family_id. public.kids has no direct tenant_id column;
tenant linkage is via kids.family_id -> families.tenant_id, which
is why the pin lives inside the sub-select. Do not simplify back
to the families-only ownership check.';



CREATE POLICY "kids_owner_select" ON "public"."kids" FOR SELECT TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text") AND ("family_id" IN ( SELECT "public"."_get_caller_tenant_family_ids"() AS "_get_caller_tenant_family_ids"))));



CREATE POLICY "kids_select_admin" ON "public"."kids" FOR SELECT TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = 'admin'::"text") AND ("family_id" IN ( SELECT "public"."_get_caller_tenant_family_ids"() AS "_get_caller_tenant_family_ids"))));



CREATE POLICY "kids_select_coach_stub" ON "public"."kids" FOR SELECT TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = 'coach'::"text") AND ("family_id" IN ( SELECT "families"."id"
   FROM "public"."families"
  WHERE ("families"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")))));



CREATE POLICY "kids_select_own_family" ON "public"."kids" FOR SELECT TO "authenticated" USING (("family_id" IN ( SELECT "families"."id"
   FROM "public"."families"
  WHERE ("families"."parent_user_id" = "auth"."uid"()))));



CREATE POLICY "kids_select_super_admin" ON "public"."kids" FOR SELECT TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = 'super_admin'::"text") AND ("family_id" IN ( SELECT "public"."_get_caller_tenant_family_ids"() AS "_get_caller_tenant_family_ids"))));



CREATE POLICY "kids_select_tenant_for_parent" ON "public"."kids" FOR SELECT USING (("family_id" IN ( SELECT "f2"."id"
   FROM "public"."families" "f2"
  WHERE ("f2"."tenant_id" = ( SELECT "f1"."tenant_id"
           FROM "public"."families" "f1"
          WHERE ("f1"."parent_user_id" = "auth"."uid"())
         LIMIT 1)))));



CREATE POLICY "kids_update_own_family" ON "public"."kids" FOR UPDATE TO "authenticated" USING (("family_id" IN ( SELECT "f"."id"
   FROM "public"."families" "f"
  WHERE (("f"."parent_user_id" = "auth"."uid"()) AND ("f"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"))))) WITH CHECK (("family_id" IN ( SELECT "f"."id"
   FROM "public"."families" "f"
  WHERE (("f"."parent_user_id" = "auth"."uid"()) AND ("f"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")))));



COMMENT ON POLICY "kids_update_own_family" ON "public"."kids" IS 'Defence-in-depth tenant pin (task #86, 2026-05-08). Same
shape as kids_insert_own_family but applied to both USING (the
row visible for update) and WITH CHECK (the new family_id after
update). Together these prevent both a cross-tenant UPDATE that
targets a foreign kid AND a same-tenant UPDATE that tries to
re-parent the row across the boundary.';



CREATE POLICY "lesson_rating_read" ON "public"."lesson_ratings" FOR SELECT TO "authenticated" USING (("public"."owns_coaching_athlete"("kid_id") OR "public"."can_access_coaching_booking"("booking_id")));



ALTER TABLE "public"."lesson_ratings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."locations" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "locations_admin_select_staff_locations" ON "public"."locations" FOR SELECT TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = 'admin'::"text") AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("id" IN ( SELECT "sl"."location_id"
   FROM "public"."staff_locations" "sl"
  WHERE ("sl"."user_id" = "auth"."uid"())))));



CREATE POLICY "locations_insert_super_admin" ON "public"."locations" FOR INSERT TO "authenticated" WITH CHECK ((("auth"."jwt"() ->> 'app_role'::"text") = 'super_admin'::"text"));



CREATE POLICY "locations_owner_select" ON "public"."locations" FOR SELECT TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text") AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")));



CREATE POLICY "locations_owner_update_stripe" ON "public"."locations" FOR UPDATE TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = ANY (ARRAY['owner'::"text", 'admin'::"text"])))) WITH CHECK ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = ANY (ARRAY['owner'::"text", 'admin'::"text"]))));



CREATE POLICY "locations_select_parent_coach" ON "public"."locations" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = ANY (ARRAY['parent'::"text", 'coach'::"text"]))));



CREATE POLICY "locations_select_super_admin" ON "public"."locations" FOR SELECT TO "authenticated" USING ((("auth"."jwt"() ->> 'app_role'::"text") = 'super_admin'::"text"));



CREATE POLICY "locations_service_all" ON "public"."locations" TO "service_role" USING (true) WITH CHECK (true);



CREATE POLICY "locations_update_super_admin" ON "public"."locations" FOR UPDATE TO "authenticated" USING ((("auth"."jwt"() ->> 'app_role'::"text") = 'super_admin'::"text")) WITH CHECK ((("auth"."jwt"() ->> 'app_role'::"text") = 'super_admin'::"text"));



ALTER TABLE "public"."marketing_ad_account_links" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "marketing_ad_account_links_delete" ON "public"."marketing_ad_account_links" FOR DELETE TO "authenticated" USING ("public"."marketing_ad_account_can_manage"("location_id"));



CREATE POLICY "marketing_ad_account_links_insert" ON "public"."marketing_ad_account_links" FOR INSERT TO "authenticated" WITH CHECK (("public"."marketing_ad_account_can_manage"("location_id") AND ((COALESCE(("auth"."jwt"() ->> 'app_role'::"text"), ''::"text") = ANY (ARRAY['super_admin'::"text", 'admin'::"text"])) OR ("allow_shared" = false))));



CREATE POLICY "marketing_ad_account_links_select" ON "public"."marketing_ad_account_links" FOR SELECT TO "authenticated" USING ("public"."marketing_ad_account_can_manage"("location_id"));



CREATE POLICY "marketing_ad_account_links_update" ON "public"."marketing_ad_account_links" FOR UPDATE TO "authenticated" USING ("public"."marketing_ad_account_can_manage"("location_id")) WITH CHECK (("public"."marketing_ad_account_can_manage"("location_id") AND ((COALESCE(("auth"."jwt"() ->> 'app_role'::"text"), ''::"text") = ANY (ARRAY['super_admin'::"text", 'admin'::"text"])) OR ("allow_shared" = false))));



ALTER TABLE "public"."marketing_report_snapshots" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."marketing_sync_control" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "measurement_read" ON "public"."coaching_measurements" FOR SELECT TO "authenticated" USING ("public"."can_access_coaching_booking"("booking_id"));



CREATE POLICY "members_select_active_plans" ON "public"."membership_plans" FOR SELECT USING ((("is_active" = true) AND ("tenant_id" = ( SELECT "t"."id"
   FROM "public"."tenants" "t"
  WHERE ("t"."id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")))));



ALTER TABLE "public"."membership_admin_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."membership_billing_date_changes" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."membership_plans" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."membership_upgrade_requests" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."memberships" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "memberships_admin_select" ON "public"."memberships" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = ANY (ARRAY['admin'::"text", 'owner'::"text"]))));



CREATE POLICY "memberships_owner_select" ON "public"."memberships" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text")));



CREATE POLICY "memberships_parent_select" ON "public"."memberships" FOR SELECT TO "authenticated" USING (("family_id" IN ( SELECT "families"."id"
   FROM "public"."families"
  WHERE ("families"."parent_user_id" = "auth"."uid"()))));



CREATE POLICY "memberships_select_super_admin" ON "public"."memberships" FOR SELECT TO "authenticated" USING ((("auth"."jwt"() ->> 'app_role'::"text") = 'super_admin'::"text"));



CREATE POLICY "memberships_service_all" ON "public"."memberships" TO "service_role" USING (true) WITH CHECK (true);



ALTER TABLE "public"."notification_log" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "occurrences_staff_read" ON "public"."booking_series_occurrences" FOR SELECT TO "authenticated" USING ("public"."can_manage_booking_location"("tenant_id", "location_id"));



ALTER TABLE "public"."orders" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "orders_owner_select" ON "public"."orders" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text")));



CREATE POLICY "orders_select_admin" ON "public"."orders" FOR SELECT TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = 'admin'::"text") AND ("tenant_id" = (NULLIF(("auth"."jwt"() ->> 'tenant_id'::"text"), ''::"text"))::"uuid")));



CREATE POLICY "orders_select_coach" ON "public"."orders" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = 'coach'::"text")));



CREATE POLICY "orders_select_own_family" ON "public"."orders" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("family_id" IN ( SELECT "families"."id"
   FROM "public"."families"
  WHERE ("families"."parent_user_id" = "auth"."uid"())))));



CREATE POLICY "override_history_staff_read" ON "public"."scheduling_override_history" FOR SELECT TO "authenticated" USING ("public"."can_manage_booking_location"("tenant_id", "location_id"));



CREATE POLICY "overrides_staff_read" ON "public"."scheduling_capacity_overrides" FOR SELECT TO "authenticated" USING ("public"."can_manage_booking_location"("tenant_id", "location_id"));



CREATE POLICY "owner reads scheduled_charges for tenant" ON "public"."scheduled_charges" FOR SELECT TO "authenticated" USING ((("tenant_id" = ((("current_setting"('request.jwt.claims'::"text", true))::"jsonb" ->> 'tenant_id'::"text"))::"uuid") AND ((("current_setting"('request.jwt.claims'::"text", true))::"jsonb" ->> 'app_role'::"text") = ANY (ARRAY['owner'::"text", 'admin'::"text"]))));



ALTER TABLE "public"."owner_notifications" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "owner_read_billing_date_changes" ON "public"."membership_billing_date_changes" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."memberships" "m"
  WHERE (("m"."id" = "membership_billing_date_changes"."membership_id") AND ("m"."tenant_id" = ((("current_setting"('request.jwt.claims'::"text", true))::"jsonb" ->> 'tenant_id'::"text"))::"uuid")))));



CREATE POLICY "owners can read their tenant admin events" ON "public"."membership_admin_events" FOR SELECT TO "authenticated" USING (("tenant_id" = ( SELECT ((("auth"."jwt"() -> 'app_metadata'::"text") ->> 'tenant_id'::"text"))::"uuid" AS "uuid")));



CREATE POLICY "parent reads own scheduled_charges" ON "public"."scheduled_charges" FOR SELECT TO "authenticated" USING (("family_id" IN ( SELECT "families"."id"
   FROM "public"."families"
  WHERE ("families"."parent_user_id" = "auth"."uid"()))));



CREATE POLICY "parents_insert_own_upgrade_requests" ON "public"."membership_upgrade_requests" FOR INSERT WITH CHECK (("family_id" IN ( SELECT "f"."id"
   FROM "public"."families" "f"
  WHERE ("f"."parent_user_id" = "auth"."uid"()))));



CREATE POLICY "parents_select_own_upgrade_requests" ON "public"."membership_upgrade_requests" FOR SELECT USING (("family_id" IN ( SELECT "f"."id"
   FROM "public"."families" "f"
  WHERE ("f"."parent_user_id" = "auth"."uid"()))));



ALTER TABLE "public"."payment_events" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "payment_events_admin_select" ON "public"."payment_events" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = ANY (ARRAY['admin'::"text", 'owner'::"text"]))));



CREATE POLICY "payment_events_owner_select" ON "public"."payment_events" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text")));



CREATE POLICY "payment_events_parent_self" ON "public"."payment_events" FOR SELECT TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = 'parent'::"text") AND ("family_id" IN ( SELECT "families"."id"
   FROM "public"."families"
  WHERE ("families"."parent_user_id" = "auth"."uid"())))));



CREATE POLICY "payment_events_select_super_admin" ON "public"."payment_events" FOR SELECT TO "authenticated" USING ((("auth"."jwt"() ->> 'app_role'::"text") = 'super_admin'::"text"));



CREATE POLICY "payment_events_service_all" ON "public"."payment_events" TO "service_role" USING (true) WITH CHECK (true);



ALTER TABLE "public"."personal_bests" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "personal_bests_select_coach" ON "public"."personal_bests" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = 'coach'::"text")));



CREATE POLICY "personal_bests_select_own_family" ON "public"."personal_bests" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("kid_id" IN ( SELECT "k"."id"
   FROM ("public"."kids" "k"
     JOIN "public"."families" "f" ON (("f"."id" = "k"."family_id")))
  WHERE (("f"."parent_user_id" = "auth"."uid"()) AND ("f"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"))))));



ALTER TABLE "public"."platform_init" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."points_ledger" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "points_ledger_owner_select" ON "public"."points_ledger" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text")));



CREATE POLICY "points_ledger_select_coach" ON "public"."points_ledger" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = 'coach'::"text")));



CREATE POLICY "points_ledger_select_own_family" ON "public"."points_ledger" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("kid_id" IN ( SELECT "k"."id"
   FROM ("public"."kids" "k"
     JOIN "public"."families" "f" ON (("f"."id" = "k"."family_id")))
  WHERE ("f"."parent_user_id" = "auth"."uid"())))));



ALTER TABLE "public"."private_lesson_notes" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "private_note_author_read" ON "public"."private_lesson_notes" FOR SELECT TO "authenticated" USING ((("recorded_by" = "auth"."uid"()) AND "public"."can_access_coaching_booking"("booking_id")));



ALTER TABLE "public"."products" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "products_owner_select" ON "public"."products" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text")));



CREATE POLICY "products_select_tenant" ON "public"."products" FOR SELECT TO "authenticated" USING (("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"));



ALTER TABLE "public"."promo_codes" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "promo_codes_admin_insert" ON "public"."promo_codes" FOR INSERT TO "authenticated" WITH CHECK ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = ANY (ARRAY['admin'::"text", 'owner'::"text"]))));



CREATE POLICY "promo_codes_admin_select" ON "public"."promo_codes" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = ANY (ARRAY['admin'::"text", 'owner'::"text"]))));



CREATE POLICY "promo_codes_admin_update" ON "public"."promo_codes" FOR UPDATE TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = ANY (ARRAY['admin'::"text", 'owner'::"text"])))) WITH CHECK ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = ANY (ARRAY['admin'::"text", 'owner'::"text"]))));



CREATE POLICY "promo_codes_service_all" ON "public"."promo_codes" TO "service_role" USING (true) WITH CHECK (true);



CREATE POLICY "referral_tracking_read" ON "public"."kid_referral_tracking" FOR SELECT TO "authenticated" USING (true);



CREATE POLICY "referral_tracking_write" ON "public"."kid_referral_tracking" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "reminder_staff_read" ON "public"."crm_reminder_intents" FOR SELECT TO "authenticated" USING ("public"."crm_can_access"("tenant_id", "location_id"));



CREATE POLICY "resource_history_read" ON "public"."scheduling_resource_history" FOR SELECT TO "authenticated" USING ("public"."can_manage_booking_location"("tenant_id", "location_id"));



CREATE POLICY "resources_read" ON "public"."scheduling_resources" FOR SELECT TO "authenticated" USING ("public"."can_manage_booking_location"("tenant_id", "location_id"));



CREATE POLICY "retention_authorized_read" ON "public"."retention_coverage" FOR SELECT TO "authenticated" USING ((((("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text") AND ("tenant_id" = (NULLIF(("auth"."jwt"() ->> 'tenant_id'::"text"), ''::"text"))::"uuid")) OR (EXISTS ( SELECT 1
   FROM "public"."super_admins"
  WHERE ("super_admins"."user_id" = "auth"."uid"())))));



CREATE POLICY "retention_authorized_read" ON "public"."retention_membership_history" FOR SELECT TO "authenticated" USING ((((("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text") AND ("tenant_id" = (NULLIF(("auth"."jwt"() ->> 'tenant_id'::"text"), ''::"text"))::"uuid")) OR (EXISTS ( SELECT 1
   FROM "public"."super_admins"
  WHERE ("super_admins"."user_id" = "auth"."uid"())))));



CREATE POLICY "retention_authorized_read" ON "public"."retention_policies" FOR SELECT TO "authenticated" USING ((((("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text") AND ("tenant_id" = (NULLIF(("auth"."jwt"() ->> 'tenant_id'::"text"), ''::"text"))::"uuid")) OR (EXISTS ( SELECT 1
   FROM "public"."super_admins"
  WHERE ("super_admins"."user_id" = "auth"."uid"())))));



CREATE POLICY "retention_authorized_read" ON "public"."retention_reporting_locations" FOR SELECT TO "authenticated" USING ((((("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text") AND ("tenant_id" = (NULLIF(("auth"."jwt"() ->> 'tenant_id'::"text"), ''::"text"))::"uuid")) OR (EXISTS ( SELECT 1
   FROM "public"."super_admins"
  WHERE ("super_admins"."user_id" = "auth"."uid"())))));



CREATE POLICY "retention_authorized_read" ON "public"."retention_segment_history" FOR SELECT TO "authenticated" USING ((((("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text") AND ("tenant_id" = (NULLIF(("auth"."jwt"() ->> 'tenant_id'::"text"), ''::"text"))::"uuid")) OR (EXISTS ( SELECT 1
   FROM "public"."super_admins"
  WHERE ("super_admins"."user_id" = "auth"."uid"())))));



ALTER TABLE "public"."retention_coverage" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."retention_membership_history" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."retention_policies" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."retention_reporting_locations" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."retention_segment_history" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "review_tracking_read" ON "public"."kid_review_tracking" FOR SELECT TO "authenticated" USING (true);



CREATE POLICY "review_tracking_write" ON "public"."kid_review_tracking" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "rules_read" ON "public"."scheduling_location_rules" FOR SELECT TO "authenticated" USING ("public"."can_manage_booking_location"("tenant_id", "location_id"));



ALTER TABLE "public"."scheduled_charges" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."scheduling_capacity_history" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."scheduling_capacity_overrides" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."scheduling_location_rules" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."scheduling_override_history" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."scheduling_resource_history" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."scheduling_resources" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."self_reported_games" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "self_reported_games_read" ON "public"."self_reported_games" FOR SELECT TO "authenticated" USING (true);



CREATE POLICY "self_reported_games_write" ON "public"."self_reported_games" FOR INSERT TO "authenticated" WITH CHECK (true);



CREATE POLICY "series_staff_read" ON "public"."booking_series" FOR SELECT TO "authenticated" USING ("public"."can_manage_booking_location"("tenant_id", "location_id"));



ALTER TABLE "public"."session_types" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "session_types_owner_select" ON "public"."session_types" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text")));



CREATE POLICY "session_types_select_tenant" ON "public"."session_types" FOR SELECT TO "authenticated" USING (("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"));



ALTER TABLE "public"."sessions" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "sessions_select_coach" ON "public"."sessions" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = 'coach'::"text")));



CREATE POLICY "sessions_select_own_family" ON "public"."sessions" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("kid_id" IN ( SELECT "k"."id"
   FROM ("public"."kids" "k"
     JOIN "public"."families" "f" ON (("f"."id" = "k"."family_id")))
  WHERE (("f"."parent_user_id" = "auth"."uid"()) AND ("f"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"))))));



ALTER TABLE "public"."staff_enrollment_requests" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."staff_locations" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "staff_locations_admin_select_own" ON "public"."staff_locations" FOR SELECT TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = 'admin'::"text") AND ("user_id" = "auth"."uid"())));



CREATE POLICY "staff_locations_owner_manage" ON "public"."staff_locations" TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text") AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"))) WITH CHECK (((("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text") AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (EXISTS ( SELECT 1
   FROM "public"."locations" "l"
  WHERE (("l"."id" = "staff_locations"."location_id") AND ("l"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"))))));



CREATE POLICY "staff_locations_owner_select" ON "public"."staff_locations" FOR SELECT TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text") AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")));



CREATE POLICY "staff_locations_super_admin" ON "public"."staff_locations" FOR SELECT TO "authenticated" USING ((("auth"."jwt"() ->> 'app_role'::"text") = 'super_admin'::"text"));



ALTER TABLE "public"."super_admins" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "super_admins_select" ON "public"."super_admins" FOR SELECT TO "authenticated" USING ((("auth"."jwt"() ->> 'app_role'::"text") = 'super_admin'::"text"));



ALTER TABLE "public"."swings" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "swings_select_coach" ON "public"."swings" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = 'coach'::"text")));



CREATE POLICY "swings_select_own_family" ON "public"."swings" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("kid_id" IN ( SELECT "k"."id"
   FROM ("public"."kids" "k"
     JOIN "public"."families" "f" ON (("f"."id" = "k"."family_id")))
  WHERE (("f"."parent_user_id" = "auth"."uid"()) AND ("f"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"))))));



ALTER TABLE "public"."tenant_config" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "tenant_config_select_anon" ON "public"."tenant_config" FOR SELECT TO "anon" USING (true);



CREATE POLICY "tenant_config_select_own" ON "public"."tenant_config" FOR SELECT TO "authenticated" USING (("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"));



CREATE POLICY "tenant_config_super_admin" ON "public"."tenant_config" TO "authenticated" USING ((("auth"."jwt"() ->> 'app_role'::"text") = 'super_admin'::"text")) WITH CHECK ((("auth"."jwt"() ->> 'app_role'::"text") = 'super_admin'::"text"));



CREATE POLICY "tenant_config_update_owner" ON "public"."tenant_config" FOR UPDATE TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text") AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"))) WITH CHECK (((("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text") AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")));



ALTER TABLE "public"."tenant_settings" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "tenant_settings_admin_all" ON "public"."tenant_settings" TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = ANY (ARRAY['admin'::"text", 'super_admin'::"text"])) AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"))) WITH CHECK (((("auth"."jwt"() ->> 'app_role'::"text") = ANY (ARRAY['admin'::"text", 'super_admin'::"text"])) AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")));



CREATE POLICY "tenant_settings_select" ON "public"."tenant_settings" FOR SELECT TO "authenticated" USING (("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"));



ALTER TABLE "public"."tenants" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "tenants_insert_super_admin" ON "public"."tenants" FOR INSERT TO "authenticated" WITH CHECK ((("auth"."jwt"() ->> 'app_role'::"text") = 'super_admin'::"text"));



CREATE POLICY "tenants_select_own" ON "public"."tenants" FOR SELECT TO "authenticated" USING (("id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"));



CREATE POLICY "tenants_select_super_admin" ON "public"."tenants" FOR SELECT TO "authenticated" USING ((("auth"."jwt"() ->> 'app_role'::"text") = 'super_admin'::"text"));



CREATE POLICY "tenants_update_super_admin" ON "public"."tenants" FOR UPDATE TO "authenticated" USING ((("auth"."jwt"() ->> 'app_role'::"text") = 'super_admin'::"text")) WITH CHECK ((("auth"."jwt"() ->> 'app_role'::"text") = 'super_admin'::"text"));



ALTER TABLE "public"."training_assets" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."training_assignments" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."training_attempts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."training_audit" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."training_courses" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."training_history" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."training_import_batches" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."training_paths" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."training_progress" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."training_revisions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."training_rules" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."training_video_views" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "training_video_views_select_own" ON "public"."training_video_views" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ((("auth"."jwt"() ->> 'app_role'::"text") = 'admin'::"text") OR ("kid_id" IN ( SELECT "k"."id"
   FROM ("public"."kids" "k"
     JOIN "public"."families" "f" ON (("f"."id" = "k"."family_id")))
  WHERE (("f"."parent_user_id" = "auth"."uid"()) AND ("f"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")))))));



ALTER TABLE "public"."training_videos" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "training_videos_admin_write_delete" ON "public"."training_videos" FOR DELETE TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = 'admin'::"text") AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")));



CREATE POLICY "training_videos_admin_write_insert" ON "public"."training_videos" FOR INSERT TO "authenticated" WITH CHECK (((("auth"."jwt"() ->> 'app_role'::"text") = 'admin'::"text") AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")));



CREATE POLICY "training_videos_admin_write_update" ON "public"."training_videos" FOR UPDATE TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = 'admin'::"text") AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"))) WITH CHECK (((("auth"."jwt"() ->> 'app_role'::"text") = 'admin'::"text") AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid")));



CREATE POLICY "training_videos_select_published" ON "public"."training_videos" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("published_at" IS NOT NULL) OR (("auth"."jwt"() ->> 'app_role'::"text") = 'admin'::"text"))));



ALTER TABLE "public"."videos" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "videos_insert_own_coach" ON "public"."videos" FOR INSERT TO "authenticated" WITH CHECK ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("uploaded_by_user_id" = "auth"."uid"()) AND (("auth"."jwt"() ->> 'app_role'::"text") = 'coach'::"text")));



CREATE POLICY "videos_insert_own_parent_to_coach" ON "public"."videos" FOR INSERT TO "authenticated" WITH CHECK ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("uploaded_by_user_id" = "auth"."uid"()) AND (("auth"."jwt"() ->> 'app_role'::"text") = 'parent'::"text") AND ("purpose" = 'parent_to_coach'::"text")));



CREATE POLICY "videos_owner_select" ON "public"."videos" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = 'owner'::"text")));



CREATE POLICY "videos_select_admin_training" ON "public"."videos" FOR SELECT TO "authenticated" USING (((("auth"."jwt"() ->> 'app_role'::"text") = 'admin'::"text") AND ("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("purpose" = 'training'::"text")));



CREATE POLICY "videos_select_assignment_parent" ON "public"."videos" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (EXISTS ( SELECT 1
   FROM ("public"."assignments" "a"
     JOIN "public"."families" "f" ON (("f"."id" = "a"."family_id")))
  WHERE (("a"."drill_video_id" = "videos"."id") AND ("a"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("f"."parent_user_id" = "auth"."uid"()) AND ("f"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"))))));



CREATE POLICY "videos_select_coach_thread" ON "public"."videos" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("auth"."jwt"() ->> 'app_role'::"text") = 'coach'::"text") AND (EXISTS ( SELECT 1
   FROM "public"."coach_messages" "cm"
  WHERE (("cm"."video_id" = "videos"."id") AND ("cm"."tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (("cm"."sender_user_id" = "auth"."uid"()) OR ("cm"."recipient_coach_user_id" = "auth"."uid"())))))));



CREATE POLICY "videos_select_own_coach" ON "public"."videos" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("uploaded_by_user_id" = "auth"."uid"()) AND (("auth"."jwt"() ->> 'app_role'::"text") = 'coach'::"text")));



CREATE POLICY "videos_select_own_parent_upload" ON "public"."videos" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND ("uploaded_by_user_id" = "auth"."uid"()) AND ("purpose" = 'parent_to_coach'::"text")));



CREATE POLICY "videos_select_recipient_parent" ON "public"."videos" FOR SELECT TO "authenticated" USING ((("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid") AND (EXISTS ( SELECT 1
   FROM ("public"."coach_messages" "cm"
     JOIN "public"."families" "f" ON (("f"."id" = "cm"."recipient_family_id")))
  WHERE (("cm"."video_id" = "videos"."id") AND ("f"."parent_user_id" = "auth"."uid"()))))));



ALTER TABLE "public"."waivers" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "waivers_select_own_tenant" ON "public"."waivers" FOR SELECT TO "authenticated" USING (("tenant_id" = (("auth"."jwt"() ->> 'tenant_id'::"text"))::"uuid"));



GRANT USAGE ON SCHEMA "auth" TO "anon";
GRANT USAGE ON SCHEMA "auth" TO "authenticated";
GRANT USAGE ON SCHEMA "auth" TO "service_role";
GRANT ALL ON SCHEMA "auth" TO "supabase_auth_admin";
GRANT ALL ON SCHEMA "auth" TO "dashboard_user";
GRANT USAGE ON SCHEMA "auth" TO "postgres";



GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";



GRANT ALL ON FUNCTION "auth"."email"() TO "dashboard_user";



GRANT ALL ON FUNCTION "auth"."jwt"() TO "postgres";
GRANT ALL ON FUNCTION "auth"."jwt"() TO "dashboard_user";



GRANT ALL ON FUNCTION "auth"."role"() TO "dashboard_user";



GRANT ALL ON FUNCTION "auth"."uid"() TO "dashboard_user";



GRANT ALL ON FUNCTION "public"."_achievements_after_assignments_review"() TO "service_role";



GRANT ALL ON FUNCTION "public"."_achievements_after_coach_messages"() TO "service_role";



GRANT ALL ON FUNCTION "public"."_achievements_after_orders"() TO "service_role";



GRANT ALL ON FUNCTION "public"."_achievements_after_personal_bests"() TO "service_role";



GRANT ALL ON FUNCTION "public"."_achievements_after_points_ledger"() TO "service_role";



GRANT ALL ON FUNCTION "public"."_achievements_after_swings"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."_get_caller_tenant_family_ids"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."_get_caller_tenant_family_ids"() TO "service_role";
GRANT ALL ON FUNCTION "public"."_get_caller_tenant_family_ids"() TO "authenticated";



REVOKE ALL ON FUNCTION "public"."_grant_achievement"("p_kid_id" "uuid", "p_key" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."_grant_achievement"("p_kid_id" "uuid", "p_key" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."_video_in_tenant"("p_video_id" "uuid", "p_tenant_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."_video_in_tenant"("p_video_id" "uuid", "p_tenant_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_video_in_tenant"("p_video_id" "uuid", "p_tenant_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."_video_is_parent_upload"("p_video_id" "uuid", "p_tenant_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."_video_is_parent_upload"("p_video_id" "uuid", "p_tenant_id" "uuid", "p_user_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."_video_is_parent_upload"("p_video_id" "uuid", "p_tenant_id" "uuid", "p_user_id" "uuid") TO "authenticated";



GRANT ALL ON FUNCTION "public"."activate_membership_with_scheduled_charge"("p_membership_id" "uuid", "p_tenant_id" "uuid", "p_family_id" "uuid", "p_amount_cents" integer, "p_charge_date" "date") TO "service_role";



GRANT ALL ON FUNCTION "public"."after_family_waiver_signed"() TO "service_role";



GRANT ALL ON FUNCTION "public"."after_membership_cancel_requested"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."archive_camp_draft"("p_event_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."archive_camp_draft"("p_event_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."archive_camp_draft"("p_event_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."assign_booking_cage"("p_booking_id" "uuid", "p_cage_number" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."assign_booking_cage"("p_booking_id" "uuid", "p_cage_number" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."assign_booking_cage"("p_booking_id" "uuid", "p_cage_number" "text") TO "authenticated";



GRANT ALL ON FUNCTION "public"."award_booking_completion_points"() TO "service_role";



GRANT ALL ON FUNCTION "public"."award_weekly_visit_points"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."book_session_with_friend"("p_tenant_id" "uuid", "p_location_id" "uuid", "p_kid_id" "uuid", "p_coach_id" "uuid", "p_session_type_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_scheduled_end" timestamp with time zone, "p_guest_name" "text", "p_guest_phone" "text", "p_guest_email" "text", "p_request_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."book_session_with_friend"("p_tenant_id" "uuid", "p_location_id" "uuid", "p_kid_id" "uuid", "p_coach_id" "uuid", "p_session_type_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_scheduled_end" timestamp with time zone, "p_guest_name" "text", "p_guest_phone" "text", "p_guest_email" "text", "p_request_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."book_session_with_friend_internal"("p_tenant_id" "uuid", "p_location_id" "uuid", "p_kid_id" "uuid", "p_coach_id" "uuid", "p_session_type_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_scheduled_end" timestamp with time zone, "p_guest_name" "text", "p_guest_phone" "text", "p_guest_email" "text") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."booking_capacity_has_room"("p_tenant" "uuid", "p_location" "uuid", "p_rental" boolean, "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_exclude" "uuid", "p_add" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."booking_capacity_has_room"("p_tenant" "uuid", "p_location" "uuid", "p_rental" boolean, "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_exclude" "uuid", "p_add" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."calendar_events"("p_location" "uuid"[], "p_start" timestamp with time zone, "p_end" timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."calendar_events"("p_location" "uuid"[], "p_start" timestamp with time zone, "p_end" timestamp with time zone) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."can_access_coaching_booking"("p_booking" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."can_access_coaching_booking"("p_booking" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."can_access_coaching_booking"("p_booking" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."can_correct_booking_instructor"("p_tenant_id" "uuid", "p_location_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."can_correct_booking_instructor"("p_tenant_id" "uuid", "p_location_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."can_correct_booking_instructor"("p_tenant_id" "uuid", "p_location_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."can_manage_booking_location"("p_tenant_id" "uuid", "p_location_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."can_manage_booking_location"("p_tenant_id" "uuid", "p_location_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."can_manage_booking_location"("p_tenant_id" "uuid", "p_location_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."can_override_booking_capacity"("p_tenant_id" "uuid", "p_location_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."can_override_booking_capacity"("p_tenant_id" "uuid", "p_location_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."can_override_booking_capacity"("p_tenant_id" "uuid", "p_location_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."cancel_assignment_for_coach"("p_assignment_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cancel_assignment_for_coach"("p_assignment_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."cancel_assignment_for_coach"("p_assignment_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."cancel_booking"("p_booking_id" "uuid", "p_reason" "text", "p_override" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cancel_booking"("p_booking_id" "uuid", "p_reason" "text", "p_override" boolean) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."cancel_booking_authorized_internal"("p_booking_id" "uuid", "p_reason" "text", "p_override" boolean) FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."cancel_booking_policy_internal"("p_booking_id" "uuid", "p_reason" "text", "p_override" boolean) FROM PUBLIC;



GRANT ALL ON FUNCTION "public"."cancel_membership"("p_membership_id" "uuid", "p_override" boolean) TO "service_role";
GRANT ALL ON FUNCTION "public"."cancel_membership"("p_membership_id" "uuid", "p_override" boolean) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."check_in_booking"("p_booking_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."check_in_booking"("p_booking_id" "uuid") TO "authenticated";



GRANT ALL ON FUNCTION "public"."check_session_credits"("p_kid_id" "uuid", "p_tenant_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."check_session_credits"("p_kid_id" "uuid", "p_tenant_id" "uuid") TO "authenticated";



GRANT ALL ON TABLE "public"."marketing_report_snapshots" TO "service_role";



REVOKE ALL ON FUNCTION "public"."claim_marketing_report"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."claim_marketing_report"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."claim_waitlist_spot"("p_waitlist_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."claim_waitlist_spot"("p_waitlist_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."coaching_history_immutable"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."complete_assignment_for_kid"("p_assignment_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."complete_assignment_for_kid"("p_assignment_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."complete_assignment_for_kid"("p_assignment_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."consume_promo_code"("p_code" "text", "p_plan_name" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."consume_promo_code"("p_code" "text", "p_plan_name" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."create_customer_booking"("p_kid_id" "uuid", "p_location_id" "uuid", "p_session_type_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_request_id" "uuid", "p_coach_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_customer_booking"("p_kid_id" "uuid", "p_location_id" "uuid", "p_session_type_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_request_id" "uuid", "p_coach_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."create_customer_booking"("p_kid_id" "uuid", "p_location_id" "uuid", "p_session_type_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_request_id" "uuid", "p_coach_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."create_public_booking"("p_tenant_slug" "text", "p_coach_id" "uuid", "p_location_id" "uuid", "p_session_type_id" "uuid", "p_kid_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_request_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_public_booking"("p_tenant_slug" "text", "p_coach_id" "uuid", "p_location_id" "uuid", "p_session_type_id" "uuid", "p_kid_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_request_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."create_public_booking"("p_tenant_slug" "text", "p_coach_id" "uuid", "p_location_id" "uuid", "p_session_type_id" "uuid", "p_kid_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_request_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."create_staff_booking"("p_kid_id" "uuid", "p_location_id" "uuid", "p_session_type_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_scheduled_end" timestamp with time zone, "p_coach_id" "uuid", "p_cage_number" "text", "p_notes" "text", "p_request_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_staff_booking"("p_kid_id" "uuid", "p_location_id" "uuid", "p_session_type_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_scheduled_end" timestamp with time zone, "p_coach_id" "uuid", "p_cage_number" "text", "p_notes" "text", "p_request_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."create_staff_booking"("p_kid_id" "uuid", "p_location_id" "uuid", "p_session_type_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_scheduled_end" timestamp with time zone, "p_coach_id" "uuid", "p_cage_number" "text", "p_notes" "text", "p_request_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."create_staff_booking_series"("p_kid_id" "uuid", "p_location_id" "uuid", "p_session_type_id" "uuid", "p_starts" timestamp with time zone[], "p_cage_number" "text", "p_notes" "text", "p_request_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_staff_booking_series"("p_kid_id" "uuid", "p_location_id" "uuid", "p_session_type_id" "uuid", "p_starts" timestamp with time zone[], "p_cage_number" "text", "p_notes" "text", "p_request_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."create_staff_booking_series"("p_kid_id" "uuid", "p_location_id" "uuid", "p_session_type_id" "uuid", "p_starts" timestamp with time zone[], "p_cage_number" "text", "p_notes" "text", "p_request_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."create_staff_walkin"("p_kid_id" "uuid", "p_location_id" "uuid", "p_session_type_id" "uuid", "p_cage_number" "text", "p_notes" "text", "p_request_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_staff_walkin"("p_kid_id" "uuid", "p_location_id" "uuid", "p_session_type_id" "uuid", "p_cage_number" "text", "p_notes" "text", "p_request_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."create_staff_walkin"("p_kid_id" "uuid", "p_location_id" "uuid", "p_session_type_id" "uuid", "p_cage_number" "text", "p_notes" "text", "p_request_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."crm_authorized_locations"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_authorized_locations"() TO "service_role";
GRANT ALL ON FUNCTION "public"."crm_authorized_locations"() TO "authenticated";



GRANT ALL ON FUNCTION "public"."crm_booking_observer"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_calendar_booking_context"("p_slug" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_calendar_booking_context"("p_slug" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_calendar_hosts"("p_calendar" "uuid", "p_start" timestamp with time zone, "p_exclude" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_calendar_hosts"("p_calendar" "uuid", "p_start" timestamp with time zone, "p_exclude" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_calendar_outcome"("p_location" "uuid", "p_id" "uuid", "p_status" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_calendar_outcome"("p_location" "uuid", "p_id" "uuid", "p_status" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."crm_calendar_outcome"("p_location" "uuid", "p_id" "uuid", "p_status" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."crm_calendar_outcome_reservation"("p_location" "uuid", "p_id" "uuid", "p_status" "text") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."crm_calendar_public"("p_slug" "text", "p_date" "date") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_calendar_public"("p_slug" "text", "p_date" "date") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_calendar_reschedule"("p_location" "uuid", "p_id" "uuid", "p_start" timestamp with time zone, "p_key" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_calendar_reschedule"("p_location" "uuid", "p_id" "uuid", "p_start" timestamp with time zone, "p_key" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."crm_calendar_reschedule"("p_location" "uuid", "p_id" "uuid", "p_start" timestamp with time zone, "p_key" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."crm_calendar_save"("p_location" "uuid", "p_data" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_calendar_save"("p_location" "uuid", "p_data" "jsonb") TO "service_role";
GRANT ALL ON FUNCTION "public"."crm_calendar_save"("p_location" "uuid", "p_data" "jsonb") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."crm_calendar_set_evaluation_service"("p_location" "uuid", "p_session_type" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_calendar_set_evaluation_service"("p_location" "uuid", "p_session_type" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."crm_calendar_snapshot"("p_location" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_calendar_snapshot"("p_location" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."crm_calendar_snapshot"("p_location" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."crm_can_access"("p_tenant" "uuid", "p_location" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_can_access"("p_tenant" "uuid", "p_location" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."crm_can_access"("p_tenant" "uuid", "p_location" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."crm_channel_connection_lease"("p_location" "uuid", "p_lease" "uuid", "p_release" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_channel_connection_lease"("p_location" "uuid", "p_lease" "uuid", "p_release" boolean) TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_channel_diagnostics_cleanup"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_channel_diagnostics_cleanup"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_channel_internal"("p_tenant" "uuid", "p_actor" "uuid", "p_role" "text", "p_location" "uuid", "p_operation" "text", "p_args" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_channel_internal"("p_tenant" "uuid", "p_actor" "uuid", "p_role" "text", "p_location" "uuid", "p_operation" "text", "p_args" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_channel_release_readiness"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_channel_release_readiness"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_connection_operators"("p_location" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_connection_operators"("p_location" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."crm_connection_operators"("p_location" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."crm_connection_setup"("p_location" "uuid", "p_binding" "jsonb", "p_config" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_connection_setup"("p_location" "uuid", "p_binding" "jsonb", "p_config" "jsonb") TO "service_role";



GRANT ALL ON FUNCTION "public"."crm_connection_setup_version"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_contact_attempt_count"("p_location" "uuid", "p_thread" "uuid", "p_phone" "text", "p_email" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_contact_attempt_count"("p_location" "uuid", "p_thread" "uuid", "p_phone" "text", "p_email" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."crm_contact_experience_version"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_contacts_execute"("p_location" "uuid", "p_command" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_contacts_execute"("p_location" "uuid", "p_command" "jsonb") TO "service_role";
GRANT ALL ON FUNCTION "public"."crm_contacts_execute"("p_location" "uuid", "p_command" "jsonb") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."crm_contacts_execute_base"("p_location" "uuid", "p_command" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_contacts_execute_base"("p_location" "uuid", "p_command" "jsonb") TO "service_role";



GRANT ALL ON FUNCTION "public"."crm_contacts_smart_lists_version"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_contacts_snapshot"("p_location" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_contacts_snapshot"("p_location" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."crm_contacts_snapshot"("p_location" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."crm_contacts_snapshot_base"("p_location" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_contacts_snapshot_base"("p_location" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_contacts_tag_target"("p_location" "uuid", "c" "jsonb", "p_scope" "text", "p_kid" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_contacts_tag_target"("p_location" "uuid", "c" "jsonb", "p_scope" "text", "p_kid" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_contacts_timestamp"("value" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_contacts_timestamp"("value" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_contacts_validate_filters"("f" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_contacts_validate_filters"("f" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_ensure_location_row"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_ensure_location_row"() TO "service_role";



GRANT ALL ON FUNCTION "public"."crm_event"("p_kind" "text", "p_author" "text", "p_body" "text", "p_status" "text", "p_sim" boolean) TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_execute"("p_location" "uuid", "p_command" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_execute"("p_location" "uuid", "p_command" "jsonb") TO "service_role";
GRANT ALL ON FUNCTION "public"."crm_execute"("p_location" "uuid", "p_command" "jsonb") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."crm_execute_before_experience"("p_location" "uuid", "p_command" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_execute_before_experience"("p_location" "uuid", "p_command" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_execute_core"("p_location" "uuid", "p_command" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_execute_core"("p_location" "uuid", "p_command" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_execute_inquiry"("p_location" "uuid", "p_command" "jsonb") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."crm_google_reply_reason"("p_location" "uuid", "p_thread" "uuid", "p_email" "text", "p_policy" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_google_reply_reason"("p_location" "uuid", "p_thread" "uuid", "p_email" "text", "p_policy" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_ingress"("p_provider" "text", "p_event_id" "text", "p_source" "uuid", "p_payload" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_ingress"("p_provider" "text", "p_event_id" "text", "p_source" "uuid", "p_payload" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_lead_booking_allow"("p_slug" "text", "p_phone" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_lead_booking_allow"("p_slug" "text", "p_phone" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_lead_conflict_guard"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_lead_conflict_guard"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_lead_execute"("p_slug" "text", "p_cmd" "jsonb", "p_hash" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_lead_execute"("p_slug" "text", "p_cmd" "jsonb", "p_hash" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_lead_execute_reservation"("p_slug" "text", "p_cmd" "jsonb", "p_hash" "text") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."crm_lead_summary"("p_id" "uuid") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."crm_message_status"("p_location" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_message_status"("p_location" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."crm_message_status"("p_location" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."crm_messaging_control"("p_tenant" "uuid", "p_actor" "uuid", "p_role" "text", "p_location" "uuid", "p_channel" "text", "p_action" "text", "p_args" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_messaging_control"("p_tenant" "uuid", "p_actor" "uuid", "p_role" "text", "p_location" "uuid", "p_channel" "text", "p_action" "text", "p_args" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_messaging_generation"("p_location" "uuid", "p_channel" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_messaging_generation"("p_location" "uuid", "p_channel" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_messaging_old_queue_guard"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_messaging_old_queue_guard"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_messaging_policy_reason"("p_location" "uuid", "p_channel" "text", "p_thread" "uuid", "p_endpoint" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_messaging_policy_reason"("p_location" "uuid", "p_channel" "text", "p_thread" "uuid", "p_endpoint" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_messaging_receive"("p_location" "uuid", "p_channel" "text", "p_attempt" "uuid", "p_provider_id" "text", "p_endpoint" "text", "p_body" "text", "p_status" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_messaging_receive"("p_location" "uuid", "p_channel" "text", "p_attempt" "uuid", "p_provider_id" "text", "p_endpoint" "text", "p_body" "text", "p_status" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_normal_mailbox"("p_tenant" "uuid", "p_actor" "uuid", "p_role" "text", "p_location" "uuid", "p_operation" "text", "p_args" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_normal_mailbox"("p_tenant" "uuid", "p_actor" "uuid", "p_role" "text", "p_location" "uuid", "p_operation" "text", "p_args" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_pilot_begin"("p_attempt" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_pilot_begin"("p_attempt" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_pilot_finish"("p_attempt" "uuid", "p_result" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_pilot_finish"("p_attempt" "uuid", "p_result" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_pilot_inbound"("p_account" "text", "p_event" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_pilot_inbound"("p_account" "text", "p_event" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_pilot_manage"("p_location" "uuid", "p_action" "text", "p_payload" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_pilot_manage"("p_location" "uuid", "p_action" "text", "p_payload" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_pilot_operator_allowed"("p_operator" "uuid", "p_tenant" "uuid", "p_location" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_pilot_operator_allowed"("p_operator" "uuid", "p_tenant" "uuid", "p_location" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_pilot_prepare"("p_location" "uuid", "p_thread" "uuid", "p_worker" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_pilot_prepare"("p_location" "uuid", "p_thread" "uuid", "p_worker" boolean) TO "service_role";



GRANT ALL ON TABLE "public"."crm_locations" TO "service_role";



GRANT ALL ON TABLE "public"."crm_outbox" TO "service_role";
GRANT SELECT ON TABLE "public"."crm_outbox" TO "authenticated";



GRANT ALL ON TABLE "public"."crm_pilot_config" TO "service_role";



GRANT ALL ON TABLE "public"."crm_threads" TO "service_role";
GRANT SELECT ON TABLE "public"."crm_threads" TO "authenticated";



REVOKE ALL ON FUNCTION "public"."crm_pilot_reason"("l" "public"."crm_locations", "t" "public"."crm_threads", "o" "public"."crm_outbox", "p" "public"."crm_pilot_config") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_pilot_reason"("l" "public"."crm_locations", "t" "public"."crm_threads", "o" "public"."crm_outbox", "p" "public"."crm_pilot_config") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_pilot_receipt"("p_attempt" "uuid", "p_leg" "text", "p_event" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_pilot_receipt"("p_attempt" "uuid", "p_leg" "text", "p_event" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_pilot_status"("p_location" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_pilot_status"("p_location" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_pilot_status_inquiry"("p_location" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_pilot_status_inquiry"("p_location" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."crm_prospect_guard"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_provider_event"("p_account" "text", "p_destination" "text", "p_event" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_provider_event"("p_account" "text", "p_destination" "text", "p_event" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_provider_event_inquiry"("p_account" "text", "p_destination" "text", "p_event" "jsonb") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."crm_reevaluate"("p_location" "uuid", "p_complete" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_reevaluate"("p_location" "uuid", "p_complete" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."crm_reevaluate"("p_location" "uuid", "p_complete" "uuid") TO "authenticated";



GRANT ALL ON FUNCTION "public"."crm_reminder_observer"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_reply_identity_allowed"("d" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_reply_identity_allowed"("d" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_snapshot"("p_location" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_snapshot"("p_location" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."crm_snapshot"("p_location" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."crm_suite_advance"("p_location" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_suite_advance"("p_location" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_suite_booking_event"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_suite_booking_event"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_suite_booking_projection"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_suite_booking_projection"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_suite_command"("p_location" "uuid", "p_command" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_suite_command"("p_location" "uuid", "p_command" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_suite_corporate"("p_location" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_suite_corporate"("p_location" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."crm_suite_corporate"("p_location" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."crm_suite_emit"("p_location" "uuid", "p_event" "text", "p_thread" "uuid", "p_key" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_suite_emit"("p_location" "uuid", "p_event" "text", "p_thread" "uuid", "p_key" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_suite_enroll"("p_location" "uuid", "p_workflow" "uuid", "p_thread" "uuid", "p_event" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_suite_enroll"("p_location" "uuid", "p_workflow" "uuid", "p_thread" "uuid", "p_event" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_suite_enrollment_event"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_suite_enrollment_event"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_suite_entity"("p_location" "uuid", "p_type" "text", "p_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_suite_entity"("p_location" "uuid", "p_type" "text", "p_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_suite_execute"("p_location" "uuid", "p_command" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_suite_execute"("p_location" "uuid", "p_command" "jsonb") TO "service_role";
GRANT ALL ON FUNCTION "public"."crm_suite_execute"("p_location" "uuid", "p_command" "jsonb") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."crm_suite_import_details"("p_location" "uuid", "p_batch" "uuid", "p_thread" "uuid", "p_raw" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_suite_import_details"("p_location" "uuid", "p_batch" "uuid", "p_thread" "uuid", "p_raw" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_suite_intake"("p_location" "uuid", "p_data" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_suite_intake"("p_location" "uuid", "p_data" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_suite_manager"("p_location" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_suite_manager"("p_location" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."crm_suite_manager"("p_location" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."crm_suite_record"("p_location" "uuid", "p_kind" "text", "p_key" "text", "p_data" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_suite_record"("p_location" "uuid", "p_kind" "text", "p_key" "text", "p_data" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_suite_reports"("p_location" "uuid", "p_filter" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_suite_reports"("p_location" "uuid", "p_filter" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."crm_suite_snapshot"("p_location" "uuid", "p_filter" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_suite_snapshot"("p_location" "uuid", "p_filter" "jsonb") TO "service_role";
GRANT ALL ON FUNCTION "public"."crm_suite_snapshot"("p_location" "uuid", "p_filter" "jsonb") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."crm_suite_validate"("p_steps" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."crm_suite_validate"("p_steps" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."custom_access_token_hook"("event" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."custom_access_token_hook"("event" "jsonb") TO "supabase_auth_admin";
GRANT ALL ON FUNCTION "public"."custom_access_token_hook"("event" "jsonb") TO "service_role";



GRANT ALL ON FUNCTION "public"."deduct_session_credit"("p_booking_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."deduct_session_credit"("p_booking_id" "uuid") TO "authenticated";



GRANT ALL ON FUNCTION "public"."deduct_session_credits"("p_kid_id" "uuid", "p_n" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."deduct_session_credits"("p_kid_id" "uuid", "p_n" integer) TO "authenticated";



GRANT ALL ON FUNCTION "public"."detect_swing_pr"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."enforce_booking_reservation"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."enforce_booking_reservation"() TO "service_role";



GRANT ALL ON FUNCTION "public"."expire_stale_waitlist_entries"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."finish_marketing_report"("p_key" "text", "p_lease" "uuid", "p_payload" "jsonb", "p_error" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."finish_marketing_report"("p_key" "text", "p_lease" "uuid", "p_payload" "jsonb", "p_error" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."fulfill_confirmed_camp_purchase"("p_confirmation_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."fulfill_confirmed_camp_purchase"("p_confirmation_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."gen_redemption_code"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_bookings_staff_checkin_roster"("p_start" timestamp with time zone, "p_end" timestamp with time zone) FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."get_checkin_instructors"("p_location_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_checkin_instructors"("p_location_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_checkin_instructors"("p_location_id" "uuid") TO "authenticated";



GRANT ALL ON FUNCTION "public"."get_coach_hours"("p_tenant_id" "uuid", "p_start_date" "date", "p_end_date" "date") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_coach_hours"("p_tenant_id" "uuid", "p_start_date" "date", "p_end_date" "date") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."get_coaching_report"("p_start" "date", "p_end" "date") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_coaching_report"("p_start" "date", "p_end" "date") TO "authenticated";



GRANT ALL ON FUNCTION "public"."get_day_slot_availability"("p_tenant_id" "uuid", "p_session_type_id" "uuid", "p_start" timestamp with time zone, "p_end" timestamp with time zone) TO "service_role";
GRANT ALL ON FUNCTION "public"."get_day_slot_availability"("p_tenant_id" "uuid", "p_session_type_id" "uuid", "p_start" timestamp with time zone, "p_end" timestamp with time zone) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."get_family_coaching_records"("p_kid" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_family_coaching_records"("p_kid" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_family_coaching_records"("p_kid" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."get_hittrax_leaderboard"("p_metric" "text", "p_scope" "text", "p_location_id" "uuid", "p_age_group" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_hittrax_leaderboard"("p_metric" "text", "p_scope" "text", "p_location_id" "uuid", "p_age_group" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_hittrax_leaderboard"("p_metric" "text", "p_scope" "text", "p_location_id" "uuid", "p_age_group" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."get_hittrax_leaderboard"("p_metric" "text", "p_scope" "text", "p_location_id" "uuid", "p_age_group" "text", "p_sport_type" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_hittrax_leaderboard"("p_metric" "text", "p_scope" "text", "p_location_id" "uuid", "p_age_group" "text", "p_sport_type" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_hittrax_leaderboard"("p_metric" "text", "p_scope" "text", "p_location_id" "uuid", "p_age_group" "text", "p_sport_type" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."get_kid_weekly_rank_delta"("p_kid_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_kid_weekly_rank_delta"("p_kid_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_kid_weekly_rank_delta"("p_kid_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."get_lesson_count_leaderboard"("p_location_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_lesson_count_leaderboard"("p_location_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_lesson_count_leaderboard"("p_location_id" "uuid") TO "authenticated";



GRANT ALL ON FUNCTION "public"."get_my_coach_id"() TO "service_role";
GRANT ALL ON FUNCTION "public"."get_my_coach_id"() TO "authenticated";



REVOKE ALL ON FUNCTION "public"."get_my_coach_preset"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_my_coach_preset"() TO "service_role";
GRANT ALL ON FUNCTION "public"."get_my_coach_preset"() TO "authenticated";



REVOKE ALL ON FUNCTION "public"."get_player_coaching_history"("p_kid" "uuid", "p_page" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_player_coaching_history"("p_kid" "uuid", "p_page" integer) TO "authenticated";



GRANT ALL ON FUNCTION "public"."get_public_availability"("p_tenant_slug" "text", "p_date_range_start" "date", "p_date_range_end" "date", "p_duration_minutes" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."get_public_availability"("p_tenant_slug" "text", "p_date_range_start" "date", "p_date_range_end" "date", "p_duration_minutes" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."get_public_availability"("p_tenant_slug" "text", "p_date_range_start" "date", "p_date_range_end" "date", "p_duration_minutes" integer) TO "authenticated";



GRANT ALL ON FUNCTION "public"."get_public_session_types"("p_tenant_slug" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_public_session_types"("p_tenant_slug" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."get_public_session_types"("p_tenant_slug" "text") TO "authenticated";



GRANT ALL ON FUNCTION "public"."get_public_tenant_info"("p_tenant_slug" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_public_tenant_info"("p_tenant_slug" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."get_public_tenant_info"("p_tenant_slug" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."get_scoped_staff_checkin_roster"("p_start" timestamp with time zone, "p_end" timestamp with time zone) FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."get_staff_checkin_roster"("p_start" timestamp with time zone, "p_end" timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_staff_checkin_roster"("p_start" timestamp with time zone, "p_end" timestamp with time zone) TO "service_role";
GRANT ALL ON FUNCTION "public"."get_staff_checkin_roster"("p_start" timestamp with time zone, "p_end" timestamp with time zone) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."get_staff_coaching_records"("p_booking" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_staff_coaching_records"("p_booking" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_staff_coaching_records"("p_booking" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."guard_booking_mutations"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."guard_booking_mutations"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."guard_camp_booking"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."guard_camp_booking"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."guard_camp_resource_configuration"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."guard_camp_resource_configuration"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."handle_new_user"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."is_scheduling_resource_free"("p_tenant" "uuid", "p_location" "uuid", "p_cage" "text", "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_exclude_booking" "uuid", "p_exclude_camp_day" "uuid") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."is_scheduling_resource_free_without_lead_buffers"("p_tenant" "uuid", "p_location" "uuid", "p_cage" "text", "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_exclude_booking" "uuid", "p_exclude_camp_day" "uuid") FROM PUBLIC;



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."booking_waitlist" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."booking_waitlist" TO "authenticated";
GRANT ALL ON TABLE "public"."booking_waitlist" TO "service_role";



GRANT ALL ON FUNCTION "public"."join_waitlist"("p_session_slot_key" "text", "p_coach_id" "uuid", "p_session_type_id" "uuid", "p_location_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_scheduled_end" timestamp with time zone) TO "service_role";
GRANT ALL ON FUNCTION "public"."join_waitlist"("p_session_slot_key" "text", "p_coach_id" "uuid", "p_session_type_id" "uuid", "p_location_id" "uuid", "p_scheduled_start" timestamp with time zone, "p_scheduled_end" timestamp with time zone) TO "authenticated";



GRANT ALL ON FUNCTION "public"."leave_waitlist"("p_waitlist_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."leave_waitlist"("p_waitlist_id" "uuid") TO "authenticated";



GRANT ALL ON FUNCTION "public"."mark_coach_message_viewed"("p_message_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."mark_coach_message_viewed"("p_message_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."mark_no_show"("p_booking_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."mark_no_show"("p_booking_id" "uuid") TO "authenticated";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."orders" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."orders" TO "authenticated";
GRANT ALL ON TABLE "public"."orders" TO "service_role";



REVOKE ALL ON FUNCTION "public"."mark_redemption_fulfilled"("p_code" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."mark_redemption_fulfilled"("p_code" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."mark_redemption_fulfilled"("p_code" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."mark_redemption_fulfilled_staff"("p_code" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."mark_redemption_fulfilled_staff"("p_code" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."mark_redemption_fulfilled_staff"("p_code" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."marketing_ad_account_can_manage"("p_location" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."marketing_ad_account_can_manage"("p_location" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."marketing_ad_account_can_manage"("p_location" "uuid") TO "authenticated";



GRANT ALL ON FUNCTION "public"."marketing_ad_account_links_guard"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."owns_coaching_athlete"("p_kid" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."owns_coaching_athlete"("p_kid" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."owns_coaching_athlete"("p_kid" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."pause_marketing_sync"("p_seconds" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."pause_marketing_sync"("p_seconds" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."pause_membership"("p_membership_id" "uuid", "p_pause_end" "date") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."pause_membership"("p_membership_id" "uuid", "p_pause_end" "date") TO "service_role";
GRANT ALL ON FUNCTION "public"."pause_membership"("p_membership_id" "uuid", "p_pause_end" "date") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."publish_waiver_version"("p_tenant_id" "uuid", "p_body_text" "text", "p_effective_date" "date") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."publish_waiver_version"("p_tenant_id" "uuid", "p_body_text" "text", "p_effective_date" "date") TO "service_role";



REVOKE ALL ON FUNCTION "public"."queue_due_marketing_reports"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."queue_due_marketing_reports"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."rate_coaching_lesson"("p_booking" "uuid", "p_score" integer, "p_comment" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."rate_coaching_lesson"("p_booking" "uuid", "p_score" integer, "p_comment" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."rate_coaching_lesson"("p_booking" "uuid", "p_score" integer, "p_comment" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."record_booking_attendance"("p_booking_id" "uuid", "p_action" "text", "p_actual_coach_id" "uuid", "p_reason" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."record_booking_attendance"("p_booking_id" "uuid", "p_action" "text", "p_actual_coach_id" "uuid", "p_reason" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."record_training_view"("p_video_id" "uuid", "p_kid_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."record_training_view"("p_video_id" "uuid", "p_kid_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."record_training_view"("p_video_id" "uuid", "p_kid_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."redeem_reward_for_kid"("p_kid_id" "uuid", "p_product_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."redeem_reward_for_kid"("p_kid_id" "uuid", "p_product_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."redeem_reward_for_kid"("p_kid_id" "uuid", "p_product_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."register_device_token"("p_expo_push_token" "text", "p_platform" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."register_device_token"("p_expo_push_token" "text", "p_platform" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."register_device_token"("p_expo_push_token" "text", "p_platform" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."remove_booking_capacity_override"("p_override_id" "uuid", "p_reason" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."remove_booking_capacity_override"("p_override_id" "uuid", "p_reason" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."remove_booking_capacity_override"("p_override_id" "uuid", "p_reason" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."request_marketing_report"("p_key" "text", "p_account" "text", "p_kind" "text", "p_from" "date", "p_to" "date", "p_parent" "text", "p_refresh" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."request_marketing_report"("p_key" "text", "p_account" "text", "p_kind" "text", "p_from" "date", "p_to" "date", "p_parent" "text", "p_refresh" boolean) TO "service_role";



REVOKE ALL ON FUNCTION "public"."require_booking_cancellation_policy"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."require_booking_cancellation_policy"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."require_booking_resource"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."require_booking_resource"() TO "service_role";



GRANT ALL ON FUNCTION "public"."restore_session_credit"("p_booking_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."restore_session_credit"("p_booking_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."resume_membership"("p_membership_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."resume_membership"("p_membership_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."resume_membership"("p_membership_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."retention_capture_family"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."retention_capture_family"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."retention_capture_kid"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."retention_capture_kid"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."retention_capture_location"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."retention_capture_location"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."retention_capture_membership"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."retention_capture_membership"() TO "service_role";



GRANT ALL ON FUNCTION "public"."retention_immutable"() TO "service_role";



GRANT ALL ON FUNCTION "public"."retention_membership_state"("j" "jsonb") TO "service_role";



GRANT ALL ON FUNCTION "public"."retention_segment_state"("j" "jsonb") TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."assignments" TO "anon";
GRANT SELECT,INSERT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."assignments" TO "authenticated";
GRANT ALL ON TABLE "public"."assignments" TO "service_role";



REVOKE ALL ON FUNCTION "public"."review_assignment"("p_assignment_id" "uuid", "p_rating" integer, "p_feedback" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."review_assignment"("p_assignment_id" "uuid", "p_rating" integer, "p_feedback" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."review_assignment"("p_assignment_id" "uuid", "p_rating" integer, "p_feedback" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."rls_auto_enable"() TO "anon";
GRANT ALL ON FUNCTION "public"."rls_auto_enable"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."rls_auto_enable"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."save_camp_draft"("p_event_id" "uuid", "p_location_id" "uuid", "p_name" "text", "p_category" "text", "p_session_type_id" "uuid", "p_capacity" integer, "p_days" "jsonb", "p_request_id" "uuid", "p_expected_version" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."save_camp_draft"("p_event_id" "uuid", "p_location_id" "uuid", "p_name" "text", "p_category" "text", "p_session_type_id" "uuid", "p_capacity" integer, "p_days" "jsonb", "p_request_id" "uuid", "p_expected_version" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."save_camp_draft"("p_event_id" "uuid", "p_location_id" "uuid", "p_name" "text", "p_category" "text", "p_session_type_id" "uuid", "p_capacity" integer, "p_days" "jsonb", "p_request_id" "uuid", "p_expected_version" integer) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."save_coaching_record"("p_request" "uuid", "p_kind" "text", "p_subject" "uuid", "p_data" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."save_coaching_record"("p_request" "uuid", "p_kind" "text", "p_subject" "uuid", "p_data" "jsonb") TO "service_role";
GRANT ALL ON FUNCTION "public"."save_coaching_record"("p_request" "uuid", "p_kind" "text", "p_subject" "uuid", "p_data" "jsonb") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."set_booking_capacity_override"("p_location_id" "uuid", "p_category" "text", "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_capacity" integer, "p_reason" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_booking_capacity_override"("p_location_id" "uuid", "p_category" "text", "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_capacity" integer, "p_reason" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."set_booking_capacity_override"("p_location_id" "uuid", "p_category" "text", "p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_capacity" integer, "p_reason" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."set_manual_location_capacity"("p_location_id" "uuid", "p_lesson_capacity" integer, "p_rental_capacity" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_manual_location_capacity"("p_location_id" "uuid", "p_lesson_capacity" integer, "p_rental_capacity" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."set_manual_location_capacity"("p_location_id" "uuid", "p_lesson_capacity" integer, "p_rental_capacity" integer) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."set_scheduling_resource"("p_location_id" "uuid", "p_cage_number" "text", "p_purpose" "text", "p_active" boolean, "p_reason" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_scheduling_resource"("p_location_id" "uuid", "p_cage_number" "text", "p_purpose" "text", "p_active" boolean, "p_reason" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."set_scheduling_resource"("p_location_id" "uuid", "p_cage_number" "text", "p_purpose" "text", "p_active" boolean, "p_reason" "text") TO "authenticated";



GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."sign_waiver"("p_waiver_id" "uuid", "p_app_version" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."sign_waiver"("p_waiver_id" "uuid", "p_app_version" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."sign_waiver"("p_waiver_id" "uuid", "p_app_version" "text") TO "authenticated";



GRANT ALL ON FUNCTION "public"."tg_training_videos_set_updated_at"() TO "service_role";



GRANT ALL ON FUNCTION "public"."toggle_swing_favorite"("p_swing_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."toggle_swing_favorite"("p_swing_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."training_apply_rules"("p_tenant" "uuid", "p_user" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."training_apply_rules"("p_tenant" "uuid", "p_user" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."training_mutate"("p_tenant" "uuid", "p_actor" "uuid", "p_action" "text", "p_id" "uuid", "p_data" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."training_mutate"("p_tenant" "uuid", "p_actor" "uuid", "p_action" "text", "p_id" "uuid", "p_data" "jsonb") TO "service_role";



GRANT ALL ON FUNCTION "public"."trg_promote_waitlist_on_cancel"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."undo_check_in"("p_booking_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."undo_check_in"("p_booking_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."update_assignment_for_coach"("p_assignment_id" "uuid", "p_title" "text", "p_description" "text", "p_due_date" "date", "p_drill_video_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."update_assignment_for_coach"("p_assignment_id" "uuid", "p_title" "text", "p_description" "text", "p_due_date" "date", "p_drill_video_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."update_assignment_for_coach"("p_assignment_id" "uuid", "p_title" "text", "p_description" "text", "p_due_date" "date", "p_drill_video_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."validate_booking_location"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."validate_booking_location"() TO "service_role";



GRANT ALL ON FUNCTION "public"."validate_promo_code"("p_code" "text", "p_plan_name" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."validate_promo_code"("p_code" "text", "p_plan_name" "text") TO "authenticated";



GRANT ALL ON TABLE "auth"."audit_log_entries" TO "dashboard_user";
GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE "auth"."audit_log_entries" TO "postgres";
GRANT SELECT ON TABLE "auth"."audit_log_entries" TO "postgres" WITH GRANT OPTION;



GRANT ALL ON TABLE "auth"."custom_oauth_providers" TO "postgres";
GRANT ALL ON TABLE "auth"."custom_oauth_providers" TO "dashboard_user";



GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE "auth"."flow_state" TO "postgres";
GRANT SELECT ON TABLE "auth"."flow_state" TO "postgres" WITH GRANT OPTION;
GRANT ALL ON TABLE "auth"."flow_state" TO "dashboard_user";



GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE "auth"."identities" TO "postgres";
GRANT SELECT ON TABLE "auth"."identities" TO "postgres" WITH GRANT OPTION;
GRANT ALL ON TABLE "auth"."identities" TO "dashboard_user";



GRANT ALL ON TABLE "auth"."instances" TO "dashboard_user";
GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE "auth"."instances" TO "postgres";
GRANT SELECT ON TABLE "auth"."instances" TO "postgres" WITH GRANT OPTION;



GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE "auth"."mfa_amr_claims" TO "postgres";
GRANT SELECT ON TABLE "auth"."mfa_amr_claims" TO "postgres" WITH GRANT OPTION;
GRANT ALL ON TABLE "auth"."mfa_amr_claims" TO "dashboard_user";



GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE "auth"."mfa_challenges" TO "postgres";
GRANT SELECT ON TABLE "auth"."mfa_challenges" TO "postgres" WITH GRANT OPTION;
GRANT ALL ON TABLE "auth"."mfa_challenges" TO "dashboard_user";



GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE "auth"."mfa_factors" TO "postgres";
GRANT SELECT ON TABLE "auth"."mfa_factors" TO "postgres" WITH GRANT OPTION;
GRANT ALL ON TABLE "auth"."mfa_factors" TO "dashboard_user";



GRANT ALL ON TABLE "auth"."mfa_recovery_code_sets" TO "postgres";
GRANT ALL ON TABLE "auth"."mfa_recovery_code_sets" TO "dashboard_user";



GRANT ALL ON TABLE "auth"."mfa_recovery_codes" TO "postgres";
GRANT ALL ON TABLE "auth"."mfa_recovery_codes" TO "dashboard_user";



GRANT ALL ON TABLE "auth"."oauth_authorizations" TO "postgres";
GRANT ALL ON TABLE "auth"."oauth_authorizations" TO "dashboard_user";



GRANT ALL ON TABLE "auth"."oauth_client_states" TO "postgres";
GRANT ALL ON TABLE "auth"."oauth_client_states" TO "dashboard_user";



GRANT ALL ON TABLE "auth"."oauth_clients" TO "postgres";
GRANT ALL ON TABLE "auth"."oauth_clients" TO "dashboard_user";



GRANT ALL ON TABLE "auth"."oauth_consents" TO "postgres";
GRANT ALL ON TABLE "auth"."oauth_consents" TO "dashboard_user";



GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE "auth"."one_time_tokens" TO "postgres";
GRANT SELECT ON TABLE "auth"."one_time_tokens" TO "postgres" WITH GRANT OPTION;
GRANT ALL ON TABLE "auth"."one_time_tokens" TO "dashboard_user";



GRANT ALL ON TABLE "auth"."refresh_tokens" TO "dashboard_user";
GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE "auth"."refresh_tokens" TO "postgres";
GRANT SELECT ON TABLE "auth"."refresh_tokens" TO "postgres" WITH GRANT OPTION;



GRANT ALL ON SEQUENCE "auth"."refresh_tokens_id_seq" TO "dashboard_user";
GRANT ALL ON SEQUENCE "auth"."refresh_tokens_id_seq" TO "postgres";



GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE "auth"."saml_providers" TO "postgres";
GRANT SELECT ON TABLE "auth"."saml_providers" TO "postgres" WITH GRANT OPTION;
GRANT ALL ON TABLE "auth"."saml_providers" TO "dashboard_user";



GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE "auth"."saml_relay_states" TO "postgres";
GRANT SELECT ON TABLE "auth"."saml_relay_states" TO "postgres" WITH GRANT OPTION;
GRANT ALL ON TABLE "auth"."saml_relay_states" TO "dashboard_user";



GRANT SELECT ON TABLE "auth"."schema_migrations" TO "postgres" WITH GRANT OPTION;



GRANT ALL ON TABLE "auth"."scim_tokens" TO "postgres";
GRANT ALL ON TABLE "auth"."scim_tokens" TO "dashboard_user";



GRANT ALL ON TABLE "auth"."scim_users" TO "postgres";
GRANT ALL ON TABLE "auth"."scim_users" TO "dashboard_user";



GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE "auth"."sessions" TO "postgres";
GRANT SELECT ON TABLE "auth"."sessions" TO "postgres" WITH GRANT OPTION;
GRANT ALL ON TABLE "auth"."sessions" TO "dashboard_user";



GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE "auth"."sso_domains" TO "postgres";
GRANT SELECT ON TABLE "auth"."sso_domains" TO "postgres" WITH GRANT OPTION;
GRANT ALL ON TABLE "auth"."sso_domains" TO "dashboard_user";



GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE "auth"."sso_providers" TO "postgres";
GRANT SELECT ON TABLE "auth"."sso_providers" TO "postgres" WITH GRANT OPTION;
GRANT ALL ON TABLE "auth"."sso_providers" TO "dashboard_user";



GRANT ALL ON TABLE "auth"."users" TO "dashboard_user";
GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE "auth"."users" TO "postgres";
GRANT SELECT ON TABLE "auth"."users" TO "postgres" WITH GRANT OPTION;



GRANT ALL ON TABLE "auth"."webauthn_challenges" TO "postgres";
GRANT ALL ON TABLE "auth"."webauthn_challenges" TO "dashboard_user";



GRANT ALL ON TABLE "auth"."webauthn_credentials" TO "postgres";
GRANT ALL ON TABLE "auth"."webauthn_credentials" TO "dashboard_user";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."achievements" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."achievements" TO "authenticated";
GRANT ALL ON TABLE "public"."achievements" TO "service_role";



GRANT ALL ON TABLE "public"."agent_auth_codes" TO "service_role";



GRANT ALL ON TABLE "public"."agent_clients" TO "service_role";



GRANT ALL ON TABLE "public"."agent_grants" TO "service_role";



GRANT ALL ON TABLE "public"."agent_operations" TO "service_role";



GRANT ALL ON TABLE "public"."agent_tokens" TO "service_role";



GRANT ALL ON TABLE "public"."assistant_interactions" TO "service_role";



GRANT ALL ON TABLE "public"."assistant_knowledge" TO "service_role";



GRANT ALL ON TABLE "public"."booking_creation_requests" TO "service_role";



GRANT ALL ON TABLE "public"."booking_friend_requests" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."bookings" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."bookings" TO "authenticated";
GRANT ALL ON TABLE "public"."bookings" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."booking_instructor_attribution" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."booking_instructor_attribution" TO "authenticated";
GRANT ALL ON TABLE "public"."booking_instructor_attribution" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."booking_instructor_history" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."booking_instructor_history" TO "authenticated";
GRANT ALL ON TABLE "public"."booking_instructor_history" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."booking_reminder_log" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."booking_reminder_log" TO "authenticated";
GRANT ALL ON TABLE "public"."booking_reminder_log" TO "service_role";



GRANT ALL ON TABLE "public"."booking_series" TO "service_role";
GRANT SELECT ON TABLE "public"."booking_series" TO "authenticated";



GRANT ALL ON TABLE "public"."booking_series_occurrences" TO "service_role";
GRANT SELECT ON TABLE "public"."booking_series_occurrences" TO "authenticated";



GRANT ALL ON TABLE "public"."camp_draft_receipts" TO "service_role";



GRANT ALL ON TABLE "public"."camp_enrollments" TO "service_role";
GRANT SELECT ON TABLE "public"."camp_enrollments" TO "authenticated";



GRANT ALL ON TABLE "public"."camp_event_days" TO "service_role";
GRANT SELECT ON TABLE "public"."camp_event_days" TO "authenticated";



GRANT ALL ON TABLE "public"."camp_events" TO "service_role";
GRANT SELECT ON TABLE "public"."camp_events" TO "authenticated";



GRANT ALL ON TABLE "public"."camp_purchase_confirmations" TO "service_role";



GRANT ALL ON TABLE "public"."camp_roster_entries" TO "service_role";
GRANT SELECT ON TABLE "public"."camp_roster_entries" TO "authenticated";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."coach_availability" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."coach_availability" TO "authenticated";
GRANT ALL ON TABLE "public"."coach_availability" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."coach_locations" TO "anon";
GRANT ALL ON TABLE "public"."coach_locations" TO "authenticated";
GRANT ALL ON TABLE "public"."coach_locations" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."coach_messages" TO "anon";
GRANT SELECT,INSERT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."coach_messages" TO "authenticated";
GRANT ALL ON TABLE "public"."coach_messages" TO "service_role";



GRANT UPDATE("viewed_at") ON TABLE "public"."coach_messages" TO "authenticated";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."coaches" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE "public"."coaches" TO "authenticated";
GRANT ALL ON TABLE "public"."coaches" TO "service_role";



GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE "public"."coaching_measurements" TO "service_role";
GRANT SELECT ON TABLE "public"."coaching_measurements" TO "authenticated";



GRANT ALL ON TABLE "public"."crm_actions" TO "service_role";
GRANT SELECT ON TABLE "public"."crm_actions" TO "authenticated";



GRANT ALL ON TABLE "public"."crm_activity" TO "service_role";
GRANT SELECT ON TABLE "public"."crm_activity" TO "authenticated";



GRANT ALL ON TABLE "public"."crm_channel_connection_leases" TO "service_role";



GRANT ALL ON TABLE "public"."crm_channel_connections" TO "service_role";



GRANT ALL ON TABLE "public"."crm_channel_diagnostics" TO "service_role";



GRANT ALL ON TABLE "public"."crm_contact_lists" TO "service_role";
GRANT SELECT ON TABLE "public"."crm_contact_lists" TO "authenticated";



GRANT ALL ON TABLE "public"."crm_contact_profiles" TO "service_role";



GRANT ALL ON TABLE "public"."crm_evaluation_openings" TO "service_role";
GRANT SELECT ON TABLE "public"."crm_evaluation_openings" TO "authenticated";



GRANT ALL ON TABLE "public"."crm_evaluation_services" TO "service_role";
GRANT SELECT ON TABLE "public"."crm_evaluation_services" TO "authenticated";



GRANT ALL ON TABLE "public"."crm_google_mailboxes" TO "service_role";



GRANT ALL ON TABLE "public"."crm_google_oauth_states" TO "service_role";



GRANT ALL ON TABLE "public"."crm_google_send_attempts" TO "service_role";



GRANT ALL ON TABLE "public"."crm_ingress_events" TO "service_role";



GRANT ALL ON TABLE "public"."crm_internal_tasks" TO "service_role";
GRANT SELECT ON TABLE "public"."crm_internal_tasks" TO "authenticated";



GRANT ALL ON TABLE "public"."crm_lead_appointments" TO "service_role";



GRANT ALL ON TABLE "public"."crm_lead_calendars" TO "service_role";



GRANT ALL ON TABLE "public"."crm_lead_receipts" TO "service_role";



GRANT ALL ON TABLE "public"."crm_messaging_actions" TO "service_role";



GRANT ALL ON TABLE "public"."crm_messaging_attempts" TO "service_role";



GRANT ALL ON TABLE "public"."crm_messaging_channels" TO "service_role";



GRANT ALL ON TABLE "public"."crm_messaging_receipts" TO "service_role";



GRANT ALL ON TABLE "public"."crm_messaging_test_recipients" TO "service_role";



GRANT ALL ON TABLE "public"."crm_operators" TO "service_role";
GRANT SELECT ON TABLE "public"."crm_operators" TO "authenticated";



GRANT ALL ON TABLE "public"."crm_pilot_attempts" TO "service_role";



GRANT ALL ON TABLE "public"."crm_provider_events" TO "service_role";
GRANT SELECT ON TABLE "public"."crm_provider_events" TO "authenticated";



GRANT ALL ON TABLE "public"."crm_reminder_intents" TO "service_role";
GRANT SELECT ON TABLE "public"."crm_reminder_intents" TO "authenticated";



GRANT ALL ON TABLE "public"."crm_suite_records" TO "service_role";
GRANT SELECT ON TABLE "public"."crm_suite_records" TO "authenticated";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."device_tokens" TO "anon";
GRANT ALL ON TABLE "public"."device_tokens" TO "authenticated";
GRANT ALL ON TABLE "public"."device_tokens" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."families" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE "public"."families" TO "authenticated";
GRANT ALL ON TABLE "public"."families" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."family_waivers" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."family_waivers" TO "authenticated";
GRANT ALL ON TABLE "public"."family_waivers" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."hq_audit_log" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."hq_audit_log" TO "authenticated";
GRANT ALL ON TABLE "public"."hq_audit_log" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."hq_invites" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."hq_invites" TO "authenticated";
GRANT ALL ON TABLE "public"."hq_invites" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."kid_achievements" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."kid_achievements" TO "authenticated";
GRANT ALL ON TABLE "public"."kid_achievements" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."kid_capture_links" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."kid_capture_links" TO "authenticated";
GRANT ALL ON TABLE "public"."kid_capture_links" TO "service_role";



GRANT SELECT("id") ON TABLE "public"."kid_capture_links" TO "authenticated";



GRANT SELECT("tenant_id") ON TABLE "public"."kid_capture_links" TO "authenticated";



GRANT SELECT("kid_id") ON TABLE "public"."kid_capture_links" TO "authenticated";



GRANT SELECT("capture_source") ON TABLE "public"."kid_capture_links" TO "authenticated";



GRANT SELECT("third_party_user_id") ON TABLE "public"."kid_capture_links" TO "authenticated";



GRANT SELECT("external_user_id") ON TABLE "public"."kid_capture_links" TO "authenticated";



GRANT SELECT("hittrax_registration_status") ON TABLE "public"."kid_capture_links" TO "authenticated";



GRANT SELECT("hittrax_release_status") ON TABLE "public"."kid_capture_links" TO "authenticated";



GRANT SELECT("association_status") ON TABLE "public"."kid_capture_links" TO "authenticated";



GRANT SELECT("associated_at") ON TABLE "public"."kid_capture_links" TO "authenticated";



GRANT SELECT("removed_at") ON TABLE "public"."kid_capture_links" TO "authenticated";



GRANT SELECT("last_polled_through") ON TABLE "public"."kid_capture_links" TO "authenticated";



GRANT SELECT("last_polled_at") ON TABLE "public"."kid_capture_links" TO "authenticated";



GRANT SELECT("last_poll_error") ON TABLE "public"."kid_capture_links" TO "authenticated";



GRANT SELECT("created_at") ON TABLE "public"."kid_capture_links" TO "authenticated";



GRANT SELECT("updated_at") ON TABLE "public"."kid_capture_links" TO "authenticated";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."kid_referral_tracking" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."kid_referral_tracking" TO "authenticated";
GRANT ALL ON TABLE "public"."kid_referral_tracking" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."kid_review_tracking" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."kid_review_tracking" TO "authenticated";
GRANT ALL ON TABLE "public"."kid_review_tracking" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."kid_swing_favorites" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."kid_swing_favorites" TO "authenticated";
GRANT ALL ON TABLE "public"."kid_swing_favorites" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."kids" TO "anon";
GRANT ALL ON TABLE "public"."kids" TO "authenticated";
GRANT ALL ON TABLE "public"."kids" TO "service_role";



GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE "public"."lesson_ratings" TO "service_role";
GRANT SELECT ON TABLE "public"."lesson_ratings" TO "authenticated";



GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."locations" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE "public"."locations" TO "authenticated";
GRANT ALL ON TABLE "public"."locations" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."marketing_ad_account_links" TO "anon";
GRANT ALL ON TABLE "public"."marketing_ad_account_links" TO "authenticated";
GRANT ALL ON TABLE "public"."marketing_ad_account_links" TO "service_role";



GRANT ALL ON TABLE "public"."marketing_sync_control" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."membership_admin_events" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."membership_admin_events" TO "authenticated";
GRANT ALL ON TABLE "public"."membership_admin_events" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."membership_billing_date_changes" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."membership_billing_date_changes" TO "authenticated";
GRANT ALL ON TABLE "public"."membership_billing_date_changes" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."membership_plans" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."membership_plans" TO "authenticated";
GRANT ALL ON TABLE "public"."membership_plans" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."membership_upgrade_requests" TO "anon";
GRANT SELECT,INSERT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."membership_upgrade_requests" TO "authenticated";
GRANT ALL ON TABLE "public"."membership_upgrade_requests" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."memberships" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."memberships" TO "authenticated";
GRANT ALL ON TABLE "public"."memberships" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."notification_log" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."notification_log" TO "authenticated";
GRANT ALL ON TABLE "public"."notification_log" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."owner_notifications" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."owner_notifications" TO "authenticated";
GRANT ALL ON TABLE "public"."owner_notifications" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."payment_events" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."payment_events" TO "authenticated";
GRANT ALL ON TABLE "public"."payment_events" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."personal_bests" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."personal_bests" TO "authenticated";
GRANT ALL ON TABLE "public"."personal_bests" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."platform_init" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."platform_init" TO "authenticated";
GRANT ALL ON TABLE "public"."platform_init" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."points_ledger" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."points_ledger" TO "authenticated";
GRANT ALL ON TABLE "public"."points_ledger" TO "service_role";



GRANT SELECT ON TABLE "public"."private_lesson_notes" TO "authenticated";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."products" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."products" TO "authenticated";
GRANT ALL ON TABLE "public"."products" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."promo_codes" TO "anon";
GRANT ALL ON TABLE "public"."promo_codes" TO "authenticated";
GRANT ALL ON TABLE "public"."promo_codes" TO "service_role";



GRANT ALL ON TABLE "public"."retention_coverage" TO "service_role";
GRANT SELECT ON TABLE "public"."retention_coverage" TO "authenticated";



GRANT ALL ON TABLE "public"."retention_membership_history" TO "service_role";
GRANT SELECT ON TABLE "public"."retention_membership_history" TO "authenticated";



GRANT ALL ON TABLE "public"."retention_policies" TO "service_role";
GRANT SELECT ON TABLE "public"."retention_policies" TO "authenticated";



GRANT ALL ON TABLE "public"."retention_reporting_locations" TO "service_role";
GRANT SELECT ON TABLE "public"."retention_reporting_locations" TO "authenticated";



GRANT ALL ON TABLE "public"."retention_segment_history" TO "service_role";
GRANT SELECT ON TABLE "public"."retention_segment_history" TO "authenticated";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."scheduled_charges" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."scheduled_charges" TO "authenticated";
GRANT ALL ON TABLE "public"."scheduled_charges" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."scheduling_capacity_history" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."scheduling_capacity_history" TO "authenticated";
GRANT ALL ON TABLE "public"."scheduling_capacity_history" TO "service_role";



GRANT ALL ON TABLE "public"."scheduling_capacity_overrides" TO "service_role";
GRANT SELECT ON TABLE "public"."scheduling_capacity_overrides" TO "authenticated";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."scheduling_location_rules" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."scheduling_location_rules" TO "authenticated";
GRANT ALL ON TABLE "public"."scheduling_location_rules" TO "service_role";



GRANT ALL ON TABLE "public"."scheduling_override_history" TO "service_role";
GRANT SELECT ON TABLE "public"."scheduling_override_history" TO "authenticated";



GRANT ALL ON TABLE "public"."scheduling_resource_history" TO "service_role";
GRANT SELECT ON TABLE "public"."scheduling_resource_history" TO "authenticated";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."scheduling_resources" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."scheduling_resources" TO "authenticated";
GRANT ALL ON TABLE "public"."scheduling_resources" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."self_reported_games" TO "anon";
GRANT ALL ON TABLE "public"."self_reported_games" TO "authenticated";
GRANT ALL ON TABLE "public"."self_reported_games" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."session_types" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."session_types" TO "authenticated";
GRANT ALL ON TABLE "public"."session_types" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."sessions" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."sessions" TO "authenticated";
GRANT ALL ON TABLE "public"."sessions" TO "service_role";



GRANT ALL ON TABLE "public"."staff_enrollment_requests" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."staff_locations" TO "anon";
GRANT ALL ON TABLE "public"."staff_locations" TO "authenticated";
GRANT ALL ON TABLE "public"."staff_locations" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."super_admins" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."super_admins" TO "authenticated";
GRANT ALL ON TABLE "public"."super_admins" TO "service_role";
GRANT INSERT,DELETE,UPDATE ON TABLE "public"."super_admins" TO "supabase_auth_admin";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."swings" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."swings" TO "authenticated";
GRANT ALL ON TABLE "public"."swings" TO "service_role";



GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."tenant_config" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE "public"."tenant_config" TO "authenticated";
GRANT ALL ON TABLE "public"."tenant_config" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."tenant_settings" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."tenant_settings" TO "authenticated";
GRANT ALL ON TABLE "public"."tenant_settings" TO "service_role";



GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."tenants" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."tenants" TO "authenticated";
GRANT ALL ON TABLE "public"."tenants" TO "service_role";



GRANT SELECT("id") ON TABLE "public"."tenants" TO "anon";



GRANT SELECT("name") ON TABLE "public"."tenants" TO "anon";



GRANT SELECT("slug") ON TABLE "public"."tenants" TO "anon";



GRANT ALL ON TABLE "public"."training_assets" TO "service_role";



GRANT ALL ON TABLE "public"."training_assignments" TO "service_role";



GRANT ALL ON TABLE "public"."training_attempts" TO "service_role";



GRANT ALL ON TABLE "public"."training_audit" TO "service_role";



GRANT ALL ON TABLE "public"."training_courses" TO "service_role";



GRANT ALL ON TABLE "public"."training_history" TO "service_role";



GRANT ALL ON TABLE "public"."training_import_batches" TO "service_role";



GRANT ALL ON TABLE "public"."training_paths" TO "service_role";



GRANT ALL ON TABLE "public"."training_progress" TO "service_role";



GRANT ALL ON TABLE "public"."training_revisions" TO "service_role";



GRANT ALL ON TABLE "public"."training_rules" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."training_video_views" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."training_video_views" TO "authenticated";
GRANT ALL ON TABLE "public"."training_video_views" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."training_videos" TO "anon";
GRANT ALL ON TABLE "public"."training_videos" TO "authenticated";
GRANT ALL ON TABLE "public"."training_videos" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."videos" TO "anon";
GRANT SELECT,INSERT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."videos" TO "authenticated";
GRANT ALL ON TABLE "public"."videos" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."waivers" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."waivers" TO "authenticated";
GRANT ALL ON TABLE "public"."waivers" TO "service_role";



ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_auth_admin" IN SCHEMA "auth" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_auth_admin" IN SCHEMA "auth" GRANT ALL ON SEQUENCES TO "dashboard_user";



ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_auth_admin" IN SCHEMA "auth" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_auth_admin" IN SCHEMA "auth" GRANT ALL ON FUNCTIONS TO "dashboard_user";



ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_auth_admin" IN SCHEMA "auth" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_auth_admin" IN SCHEMA "auth" GRANT ALL ON TABLES TO "dashboard_user";



ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT UPDATE ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT UPDATE ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";







