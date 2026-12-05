-- ============================================================================
-- BENZWELL AI — Migration 002: Private Storage Buckets & Storage RLS Policies
-- Run AFTER 001_initial_schema.sql in Supabase SQL Editor.
-- Safe to re-run without deleting existing files.
-- ============================================================================

-- Create private storage buckets with strict size and MIME restrictions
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

-- Ensure RLS is active on storage.objects (enabled by default in Supabase)
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;

-- Enforce user-isolated folder paths: {user_id}/{filename}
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
