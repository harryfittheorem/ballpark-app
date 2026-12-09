-- Add coach_type and phone columns to public.coaches
-- coach_type distinguishes Hitting Instructor vs Specialty Coach
ALTER TABLE public.coaches
  ADD COLUMN IF NOT EXISTS coach_type text,
  ADD COLUMN IF NOT EXISTS phone text;

ALTER TABLE public.coaches
  DROP CONSTRAINT IF EXISTS coaches_coach_type_check;

ALTER TABLE public.coaches
  ADD CONSTRAINT coaches_coach_type_check
    CHECK (coach_type IS NULL OR coach_type IN ('hitting_instructor', 'specialty_coach'));
