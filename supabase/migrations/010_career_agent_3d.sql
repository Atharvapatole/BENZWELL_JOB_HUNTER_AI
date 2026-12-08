-- ============================================================================
-- Migration 010: BENZWELL AI 3D Career Agent & Expanded Interview Modes
-- Safe, idempotent migration preserving all existing data and RLS isolation.
-- ============================================================================

-- 1. Support Managerial interviews and target Industry on interview_sessions
ALTER TABLE public.interview_sessions
  ADD COLUMN IF NOT EXISTS industry TEXT;

ALTER TABLE public.interview_sessions
  DROP CONSTRAINT IF EXISTS interview_sessions_setup_interview_type_check;

ALTER TABLE public.interview_sessions
  ADD CONSTRAINT interview_sessions_setup_interview_type_check
  CHECK (setup_interview_type IN ('HR', 'Technical', 'Behavioral', 'Managerial', 'General', 'Custom'));

-- 2. Store user 3D visual performance & replaceable GLB/VRM model preferences cleanly
ALTER TABLE public.interview_settings
  ADD COLUMN IF NOT EXISTS avatar_quality TEXT NOT NULL DEFAULT 'balanced'
    CHECK (avatar_quality IN ('high', 'balanced', 'performance')),
  ADD COLUMN IF NOT EXISTS avatar_model_url TEXT,
  ADD COLUMN IF NOT EXISTS prefer_2d_fallback BOOLEAN NOT NULL DEFAULT FALSE;

-- 3. Persistent 3D Career Agent Conversations
CREATE TABLE IF NOT EXISTS public.career_agent_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'Career Strategy Session',
  messages JSONB NOT NULL DEFAULT '[]'::jsonb,
  context_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_career_agent_conv_user_updated
  ON public.career_agent_conversations(user_id, updated_at DESC);

DROP TRIGGER IF EXISTS trg_career_agent_conv_updated_at ON public.career_agent_conversations;
CREATE TRIGGER trg_career_agent_conv_updated_at
  BEFORE UPDATE ON public.career_agent_conversations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.career_agent_conversations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own career agent conversations" ON public.career_agent_conversations;
CREATE POLICY "Users manage own career agent conversations"
  ON public.career_agent_conversations
  FOR ALL
  USING (auth.uid() = user_id OR public.is_superadmin())
  WITH CHECK (auth.uid() = user_id OR public.is_superadmin());
