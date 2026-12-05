-- ============================================================================
-- BENZWELL AI — Migration 002: Private Storage Buckets & Storage RLS Policies
-- Run AFTER 001_initial_schema.sql in Supabase SQL Editor.
-- Safe to re-run without deleting existing files.
--
-- Note: Supabase already enables Row Level Security on `storage.objects` by
-- default. Running `ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY` in
-- the SQL Editor fails with `ERROR: 42501: must be owner of table objects`
-- because `storage.objects` is owned by `supabase_storage_admin`.
-- ============================================================================

-- 1. Create private storage buckets with strict size and MIME restrictions
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  (
    'resumes',
    'resumes',
    FALSE,
    10485760,
    ARRAY[
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ]
  ),
  (
    'resume-versions',
    'resume-versions',
    FALSE,
    10485760,
    ARRAY[
      'application/pdf',
      'text/markdown',
      'text/plain'
    ]
  )
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 2. Storage RLS Policies for user-isolated folder paths: {user_id}/{filename}
-- Wrapped safely in case the SQL Editor role lacks ownership of storage.objects.
-- If skipped with a NOTICE, create the 4 policies in Supabase Dashboard ->
-- Storage -> Policies for buckets `resumes` and `resume-versions`.
DO $$
BEGIN
  DROP POLICY IF EXISTS "Users upload own resumes" ON storage.objects;
  CREATE POLICY "Users upload own resumes" ON storage.objects
    FOR INSERT
    WITH CHECK (
      bucket_id IN ('resumes', 'resume-versions')
      AND auth.uid() IS NOT NULL
      AND auth.uid()::text = (storage.foldername(name))[1]
    );

  DROP POLICY IF EXISTS "Users read own resumes" ON storage.objects;
  CREATE POLICY "Users read own resumes" ON storage.objects
    FOR SELECT
    USING (
      bucket_id IN ('resumes', 'resume-versions')
      AND auth.uid() IS NOT NULL
      AND auth.uid()::text = (storage.foldername(name))[1]
    );

  DROP POLICY IF EXISTS "Users update own resumes" ON storage.objects;
  CREATE POLICY "Users update own resumes" ON storage.objects
    FOR UPDATE
    USING (
      bucket_id IN ('resumes', 'resume-versions')
      AND auth.uid() IS NOT NULL
      AND auth.uid()::text = (storage.foldername(name))[1]
    )
    WITH CHECK (
      bucket_id IN ('resumes', 'resume-versions')
      AND auth.uid() IS NOT NULL
      AND auth.uid()::text = (storage.foldername(name))[1]
    );

  DROP POLICY IF EXISTS "Users delete own resumes" ON storage.objects;
  CREATE POLICY "Users delete own resumes" ON storage.objects
    FOR DELETE
    USING (
      bucket_id IN ('resumes', 'resume-versions')
      AND auth.uid() IS NOT NULL
      AND auth.uid()::text = (storage.foldername(name))[1]
    );
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Skipped storage.objects policy DDL due to table ownership (42501). Add policies via Supabase Dashboard -> Storage -> Policies using: auth.uid()::text = (storage.foldername(name))[1]';
END;
$$;
