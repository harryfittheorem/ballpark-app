-- Skip weekly visit point awards when a completed booking has no member kid_id (e.g., CRM lead appointments).
-- Additive: replaces public.award_weekly_visit_points() only.
BEGIN;
CREATE OR REPLACE FUNCTION public.award_weekly_visit_points()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_week_count  int;
  v_award       int;
  v_new_balance int;
BEGIN
  IF NEW.status IS DISTINCT FROM 'completed' THEN RETURN NEW; END IF;
  IF OLD.status = 'completed'                THEN RETURN NEW; END IF;
  IF NEW.is_guest OR NEW.kid_id IS NULL      THEN RETURN NEW; END IF;

  SELECT COUNT(*)::int
    INTO v_week_count
    FROM public.bookings
   WHERE kid_id      = NEW.kid_id
     AND tenant_id   = NEW.tenant_id
     AND status      = 'completed'
     AND is_guest    = false
     AND date_trunc('week', scheduled_start AT TIME ZONE 'UTC')
       = date_trunc('week', NEW.scheduled_start AT TIME ZONE 'UTC');

  v_award := CASE
    WHEN v_week_count = 1 THEN 2
    WHEN v_week_count = 2 THEN 3
    ELSE 5
  END;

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
    UPDATE public.kids
       SET points_balance = points_balance - v_award
     WHERE id = NEW.kid_id;
  END;

  RETURN NEW;
END;
$$;
COMMIT;
