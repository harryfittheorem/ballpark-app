-- =============================================================================
-- kid-avatars storage bucket + family/kid-scoped RLS policies
-- =============================================================================
-- Dedicated private bucket for athlete profile pictures.
-- Enforces image MIME types and a 5 MB per-file size limit.
-- Path convention: <family_id>/<kid_id>/<filename>
--
-- Families can SELECT, INSERT, UPDATE, and DELETE avatar objects ONLY under a
-- <family_id>/<kid_id>/ prefix belonging to their own family and kid.
-- =============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'kid-avatars',
  'kid-avatars',
  false,
  5242880, -- 5 MB max per profile picture
  ARRAY[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/heic',
    'image/heif'
  ]
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Ensure any legacy public-read policy is removed.
DROP POLICY IF EXISTS kid_avatars_read_all ON storage.objects;
DROP POLICY IF EXISTS kid_avatars_select_own_family ON storage.objects;
DROP POLICY IF EXISTS kid_avatars_insert_own_family ON storage.objects;
DROP POLICY IF EXISTS kid_avatars_update_own_family ON storage.objects;
DROP POLICY IF EXISTS kid_avatars_delete_own_family ON storage.objects;

CREATE POLICY kid_avatars_select_own_family ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'kid-avatars'
    AND EXISTS (
      SELECT 1
      FROM public.kids k
      JOIN public.families f ON f.id = k.family_id
      WHERE f.parent_user_id = auth.uid()
        AND f.id::text = (storage.foldername(name))[1]
        AND k.id::text = (storage.foldername(name))[2]
    )
  );

CREATE POLICY kid_avatars_insert_own_family ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'kid-avatars'
    AND EXISTS (
      SELECT 1
      FROM public.kids k
      JOIN public.families f ON f.id = k.family_id
      WHERE f.parent_user_id = auth.uid()
        AND f.id::text = (storage.foldername(name))[1]
        AND k.id::text = (storage.foldername(name))[2]
    )
  );

CREATE POLICY kid_avatars_update_own_family ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'kid-avatars'
    AND EXISTS (
      SELECT 1
      FROM public.kids k
      JOIN public.families f ON f.id = k.family_id
      WHERE f.parent_user_id = auth.uid()
        AND f.id::text = (storage.foldername(name))[1]
        AND k.id::text = (storage.foldername(name))[2]
    )
  )
  WITH CHECK (
    bucket_id = 'kid-avatars'
    AND EXISTS (
      SELECT 1
      FROM public.kids k
      JOIN public.families f ON f.id = k.family_id
      WHERE f.parent_user_id = auth.uid()
        AND f.id::text = (storage.foldername(name))[1]
        AND k.id::text = (storage.foldername(name))[2]
    )
  );

CREATE POLICY kid_avatars_delete_own_family ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'kid-avatars'
    AND EXISTS (
      SELECT 1
      FROM public.kids k
      JOIN public.families f ON f.id = k.family_id
      WHERE f.parent_user_id = auth.uid()
        AND f.id::text = (storage.foldername(name))[1]
        AND k.id::text = (storage.foldername(name))[2]
    )
  );
