-- ============================================================================
-- BENZWELL AI — Migration 008: AI Interview Coach, Company Intelligence,
-- Interactive Mock Interviews, STAR Coach, Interview Calendar & Reminders
-- Non-destructive, idempotent SQL migration safe for Supabase SQL Editor.
-- ============================================================================

-- 1. COMPANY RESEARCH CACHE (Shared non-personal public intelligence cache)
CREATE TABLE IF NOT EXISTS public.company_research_cache (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_key TEXT NOT NULL UNIQUE,
  company_name TEXT NOT NULL,
  industry TEXT,
  business_model TEXT,
  products_services JSONB NOT NULL DEFAULT '[]'::jsonb,
  mission_values TEXT,
  recent_developments JSONB NOT NULL DEFAULT '[]'::jsonb,
  verified_sources JSONB NOT NULL DEFAULT '[]'::jsonb,
  research_status TEXT NOT NULL DEFAULT 'limited'
    CHECK (research_status IN ('verified', 'partial', 'limited')),
  limitation_note TEXT,
  retrieved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '7 days'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_company_research_key_exp
  ON public.company_research_cache(company_key, expires_at DESC);

ALTER TABLE public.company_research_cache ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated users read company research cache" ON public.company_research_cache;
CREATE POLICY "Authenticated users read company research cache"
  ON public.company_research_cache
  FOR SELECT
  USING (auth.uid() IS NOT NULL OR public.is_superadmin());

-- 2. INTERVIEW PREPARATIONS (Personalized interview kits per user & job)
CREATE TABLE IF NOT EXISTS public.interview_preparations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  job_id UUID REFERENCES public.jobs(id) ON DELETE SET NULL,
  application_id UUID REFERENCES public.applications(id) ON DELETE SET NULL,
  resume_id UUID REFERENCES public.resumes(id) ON DELETE SET NULL,
  company_name TEXT NOT NULL,
  job_title TEXT NOT NULL,
  location TEXT,
  difficulty TEXT NOT NULL DEFAULT 'Intermediate'
    CHECK (difficulty IN ('Beginner', 'Intermediate', 'Advanced', 'Expert')),
  generation_source TEXT NOT NULL DEFAULT 'manual'
    CHECK (generation_source IN ('manual', 'auto_discovery', 'auto_application')),
  status TEXT NOT NULL DEFAULT 'ready'
    CHECK (status IN ('generating', 'ready', 'failed')),
  company_intelligence JSONB NOT NULL DEFAULT '{}'::jsonb,
  role_analysis JSONB NOT NULL DEFAULT '{}'::jsonb,
  question_count INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  notified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Prevent duplicate preparation kits for the same user and job
CREATE UNIQUE INDEX IF NOT EXISTS uq_interview_prep_user_job
  ON public.interview_preparations(user_id, job_id)
  WHERE job_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_interview_prep_user_created
  ON public.interview_preparations(user_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_interview_prep_updated_at ON public.interview_preparations;
CREATE TRIGGER trg_interview_prep_updated_at
  BEFORE UPDATE ON public.interview_preparations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.interview_preparations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own interview preparations" ON public.interview_preparations;
CREATE POLICY "Users manage own interview preparations"
  ON public.interview_preparations
  FOR ALL
  USING (auth.uid() = user_id OR public.is_superadmin())
  WITH CHECK (auth.uid() = user_id OR public.is_superadmin());

-- 3. INTERVIEW SESSIONS (Interactive Mock Interview runner state)
CREATE TABLE IF NOT EXISTS public.interview_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  preparation_id UUID REFERENCES public.interview_preparations(id) ON DELETE CASCADE,
  job_id UUID REFERENCES public.jobs(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  company_name TEXT NOT NULL,
  job_title TEXT NOT NULL,
  interview_type TEXT NOT NULL DEFAULT 'mixed'
    CHECK (interview_type IN ('mixed', 'technical', 'hr', 'behavioral', 'situational', 'company', 'role', 'problem_solving', 'communication', 'leadership')),
  difficulty TEXT NOT NULL DEFAULT 'Intermediate'
    CHECK (difficulty IN ('Beginner', 'Intermediate', 'Advanced', 'Expert')),
  mode TEXT NOT NULL DEFAULT 'text'
    CHECK (mode IN ('text', 'voice')),
  duration_minutes INTEGER NOT NULL DEFAULT 30,
  question_count INTEGER NOT NULL DEFAULT 5,
  current_index INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'paused', 'completed', 'abandoned')),
  focus_weaknesses TEXT[] NOT NULL DEFAULT '{}',
  overall_score INTEGER,
  technical_score INTEGER,
  communication_score INTEGER,
  behavioral_score INTEGER,
  report_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paused_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_interview_sessions_user_created
  ON public.interview_sessions(user_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_interview_sessions_updated_at ON public.interview_sessions;
CREATE TRIGGER trg_interview_sessions_updated_at
  BEFORE UPDATE ON public.interview_sessions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.interview_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own interview sessions" ON public.interview_sessions;
CREATE POLICY "Users manage own interview sessions"
  ON public.interview_sessions
  FOR ALL
  USING (auth.uid() = user_id OR public.is_superadmin())
  WITH CHECK (auth.uid() = user_id OR public.is_superadmin());

-- 4. INTERVIEW QUESTIONS (Kit questions & session-specific questions)
CREATE TABLE IF NOT EXISTS public.interview_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  preparation_id UUID REFERENCES public.interview_preparations(id) ON DELETE CASCADE,
  session_id UUID REFERENCES public.interview_sessions(id) ON DELETE CASCADE,
  order_index INTEGER NOT NULL DEFAULT 0,
  category TEXT NOT NULL DEFAULT 'technical'
    CHECK (category IN ('hr', 'technical', 'behavioral', 'situational', 'company', 'role', 'experience', 'problem_solving', 'communication', 'leadership')),
  difficulty TEXT NOT NULL DEFAULT 'Intermediate'
    CHECK (difficulty IN ('Beginner', 'Intermediate', 'Advanced', 'Expert')),
  question_text TEXT NOT NULL,
  skill_evaluated TEXT NOT NULL DEFAULT '',
  why_it_matters TEXT NOT NULL DEFAULT '',
  suggested_structure TEXT NOT NULL DEFAULT '',
  relevant_resume_experience TEXT NOT NULL DEFAULT '',
  sample_answer TEXT NOT NULL DEFAULT '',
  needs_user_context BOOLEAN NOT NULL DEFAULT FALSE,
  context_prompt TEXT,
  saved_for_practice BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_interview_questions_prep
  ON public.interview_questions(preparation_id, order_index);
CREATE INDEX IF NOT EXISTS idx_interview_questions_session
  ON public.interview_questions(session_id, order_index);
CREATE INDEX IF NOT EXISTS idx_interview_questions_user
  ON public.interview_questions(user_id, saved_for_practice);

ALTER TABLE public.interview_questions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own interview questions" ON public.interview_questions;
CREATE POLICY "Users manage own interview questions"
  ON public.interview_questions
  FOR ALL
  USING (auth.uid() = user_id OR public.is_superadmin())
  WITH CHECK (auth.uid() = user_id OR public.is_superadmin());

-- 5. INTERVIEW ANSWERS (User responses, voice transcript, improved STAR drafts)
CREATE TABLE IF NOT EXISTS public.interview_answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  session_id UUID NOT NULL REFERENCES public.interview_sessions(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES public.interview_questions(id) ON DELETE CASCADE,
  answer_mode TEXT NOT NULL DEFAULT 'text' CHECK (answer_mode IN ('text', 'voice')),
  answer_text TEXT NOT NULL,
  transcript_confidence NUMERIC,
  audio_duration_seconds INTEGER,
  retain_audio_consent BOOLEAN NOT NULL DEFAULT FALSE,
  audio_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  saved_improved_answer TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_interview_answers_session_question UNIQUE (session_id, question_id)
);

CREATE INDEX IF NOT EXISTS idx_interview_answers_user_session
  ON public.interview_answers(user_id, session_id);

DROP TRIGGER IF EXISTS trg_interview_answers_updated_at ON public.interview_answers;
CREATE TRIGGER trg_interview_answers_updated_at
  BEFORE UPDATE ON public.interview_answers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.interview_answers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own interview answers" ON public.interview_answers;
CREATE POLICY "Users manage own interview answers"
  ON public.interview_answers
  FOR ALL
  USING (auth.uid() = user_id OR public.is_superadmin())
  WITH CHECK (auth.uid() = user_id OR public.is_superadmin());

-- 6. INTERVIEW EVALUATIONS (Weighted scoring + STAR coaching feedback)
CREATE TABLE IF NOT EXISTS public.interview_evaluations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  session_id UUID NOT NULL REFERENCES public.interview_sessions(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES public.interview_questions(id) ON DELETE CASCADE,
  answer_id UUID NOT NULL UNIQUE REFERENCES public.interview_answers(id) ON DELETE CASCADE,
  category TEXT NOT NULL DEFAULT 'technical',
  total_score INTEGER NOT NULL CHECK (total_score BETWEEN 0 AND 100),
  category_scores JSONB NOT NULL DEFAULT '{}'::jsonb,
  max_weights JSONB NOT NULL DEFAULT '{}'::jsonb,
  strengths TEXT[] NOT NULL DEFAULT '{}',
  missing_points TEXT[] NOT NULL DEFAULT '{}',
  improvements TEXT[] NOT NULL DEFAULT '{}',
  suggested_structure TEXT NOT NULL DEFAULT '',
  improved_answer TEXT NOT NULL DEFAULT '',
  next_skills TEXT[] NOT NULL DEFAULT '{}',
  star_analysis JSONB NOT NULL DEFAULT '{}'::jsonb,
  disclaimer TEXT NOT NULL DEFAULT 'Practice assessment only: scores highlight strengths and areas to improve and do not predict hiring outcomes.',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_interview_evaluations_session
  ON public.interview_evaluations(session_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_interview_evaluations_user
  ON public.interview_evaluations(user_id, created_at DESC);

ALTER TABLE public.interview_evaluations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users view own interview evaluations" ON public.interview_evaluations;
CREATE POLICY "Users view own interview evaluations"
  ON public.interview_evaluations
  FOR ALL
  USING (auth.uid() = user_id OR public.is_superadmin())
  WITH CHECK (auth.uid() = user_id OR public.is_superadmin());

-- 7. INTERVIEW SCHEDULES (User Interview Calendar)
CREATE TABLE IF NOT EXISTS public.interview_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  job_id UUID REFERENCES public.jobs(id) ON DELETE SET NULL,
  preparation_id UUID REFERENCES public.interview_preparations(id) ON DELETE SET NULL,
  company_name TEXT NOT NULL,
  job_title TEXT NOT NULL,
  interview_date DATE NOT NULL,
  interview_time TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  scheduled_at_utc TIMESTAMPTZ NOT NULL,
  interview_type TEXT NOT NULL DEFAULT 'Technical Round',
  location_or_link TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'Upcoming'
    CHECK (status IN ('Upcoming', 'Completed', 'Rescheduled', 'Cancelled')),
  reminder_offsets_minutes INTEGER[] NOT NULL DEFAULT '{1440, 180, 30}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_interview_schedules_user_utc
  ON public.interview_schedules(user_id, scheduled_at_utc ASC);

DROP TRIGGER IF EXISTS trg_interview_schedules_updated_at ON public.interview_schedules;
CREATE TRIGGER trg_interview_schedules_updated_at
  BEFORE UPDATE ON public.interview_schedules
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.interview_schedules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own interview schedules" ON public.interview_schedules;
CREATE POLICY "Users manage own interview schedules"
  ON public.interview_schedules
  FOR ALL
  USING (auth.uid() = user_id OR public.is_superadmin())
  WITH CHECK (auth.uid() = user_id OR public.is_superadmin());

-- 8. INTERVIEW REMINDERS (Delivered via QStash Central Scheduler sweep)
CREATE TABLE IF NOT EXISTS public.interview_reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  schedule_id UUID NOT NULL REFERENCES public.interview_schedules(id) ON DELETE CASCADE,
  offset_minutes INTEGER NOT NULL,
  scheduled_for_utc TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'cancelled', 'failed')),
  idempotency_key TEXT NOT NULL UNIQUE,
  retry_count INTEGER NOT NULL DEFAULT 0,
  sent_at TIMESTAMPTZ,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_interview_reminders_due
  ON public.interview_reminders(status, scheduled_for_utc ASC);
CREATE INDEX IF NOT EXISTS idx_interview_reminders_schedule
  ON public.interview_reminders(schedule_id);

ALTER TABLE public.interview_reminders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users view own interview reminders" ON public.interview_reminders;
CREATE POLICY "Users view own interview reminders"
  ON public.interview_reminders
  FOR SELECT
  USING (auth.uid() = user_id OR public.is_superadmin());

-- 9. INTERVIEW PROGRESS (Real longitudinal analytics per user)
CREATE TABLE IF NOT EXISTS public.interview_progress (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  completed_sessions INTEGER NOT NULL DEFAULT 0,
  average_score NUMERIC NOT NULL DEFAULT 0,
  technical_score NUMERIC NOT NULL DEFAULT 0,
  communication_score NUMERIC NOT NULL DEFAULT 0,
  behavioral_score NUMERIC NOT NULL DEFAULT 0,
  weak_skills TEXT[] NOT NULL DEFAULT '{}',
  recurring_mistakes TEXT[] NOT NULL DEFAULT '{}',
  recommended_topics JSONB NOT NULL DEFAULT '[]'::jsonb,
  score_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_session_id UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_interview_progress_updated_at ON public.interview_progress;
CREATE TRIGGER trg_interview_progress_updated_at
  BEFORE UPDATE ON public.interview_progress
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.interview_progress ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users view own interview progress" ON public.interview_progress;
CREATE POLICY "Users view own interview progress"
  ON public.interview_progress
  FOR ALL
  USING (auth.uid() = user_id OR public.is_superadmin())
  WITH CHECK (auth.uid() = user_id OR public.is_superadmin());

-- 10. INTERVIEW SETTINGS (Per-user Interview Coach automation & privacy controls)
CREATE TABLE IF NOT EXISTS public.interview_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  auto_kit_on_discovery BOOLEAN NOT NULL DEFAULT TRUE,
  auto_kit_on_application BOOLEAN NOT NULL DEFAULT TRUE,
  auto_mock_recommendations BOOLEAN NOT NULL DEFAULT TRUE,
  telegram_notifications_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  preferred_difficulty TEXT NOT NULL DEFAULT 'Intermediate'
    CHECK (preferred_difficulty IN ('Beginner', 'Intermediate', 'Advanced', 'Expert')),
  default_question_count INTEGER NOT NULL DEFAULT 10,
  preferred_duration_minutes INTEGER NOT NULL DEFAULT 30,
  voice_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  retain_audio_consent BOOLEAN NOT NULL DEFAULT FALSE,
  default_reminder_offsets INTEGER[] NOT NULL DEFAULT '{1440, 180, 30}',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_interview_settings_updated_at ON public.interview_settings;
CREATE TRIGGER trg_interview_settings_updated_at
  BEFORE UPDATE ON public.interview_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.interview_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own interview settings" ON public.interview_settings;
CREATE POLICY "Users manage own interview settings"
  ON public.interview_settings
  FOR ALL
  USING (auth.uid() = user_id OR public.is_superadmin())
  WITH CHECK (auth.uid() = user_id OR public.is_superadmin());

-- 11. SEED SUPERADMIN INTERVIEW COACH GLOBAL CONTROLS
INSERT INTO public.admin_settings (setting_key, setting_value, is_secret)
VALUES (
  'interview_coach_config',
  '{"enabled": true, "auto_prep_enabled": true, "default_question_count": 10, "max_question_count": 35, "max_session_duration_minutes": 60, "voice_enabled": true, "telegram_notifications_enabled": true, "reminders_enabled": true}'::jsonb,
  FALSE
)
ON CONFLICT (setting_key) DO NOTHING;
