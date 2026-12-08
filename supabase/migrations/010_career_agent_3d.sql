-- ============================================================================
-- Migration 010: BENZWELL AI Interview Coach — 3D Human Interviewer Settings
-- Safe, idempotent migration expanding interview types and 3D render options.
-- ============================================================================

-- 1. Support Managerial interviews and target Industry on interview_sessions
ALTER TABLE public.interview_sessions
  ADD COLUMN IF NOT EXISTS industry TEXT;

ALTER TABLE public.interview_sessions
  DROP CONSTRAINT IF EXISTS interview_sessions_setup_interview_type_check;

ALTER TABLE public.interview_sessions
  ADD CONSTRAINT interview_sessions_setup_interview_type_check
  CHECK (setup_interview_type IN ('HR', 'Technical', 'Behavioral', 'Managerial', 'General', 'Custom'));

-- 2. Store user 3D visual performance & replaceable GLB/VRM human model preferences cleanly
ALTER TABLE public.interview_settings
  ADD COLUMN IF NOT EXISTS avatar_quality TEXT NOT NULL DEFAULT 'balanced'
    CHECK (avatar_quality IN ('high', 'balanced', 'performance')),
  ADD COLUMN IF NOT EXISTS avatar_model_url TEXT,
  ADD COLUMN IF NOT EXISTS prefer_2d_fallback BOOLEAN NOT NULL DEFAULT FALSE;
