-- Allow manually created families (e.g. assigned session packs) without an auth user yet.
ALTER TABLE public.families ALTER COLUMN parent_user_id DROP NOT NULL;
