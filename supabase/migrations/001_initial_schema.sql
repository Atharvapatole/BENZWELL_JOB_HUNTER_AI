-- ============================================================================
-- BENZWELL AI — Initial Database Schema, Indexes, Triggers & RLS Policies
-- Execute in Supabase SQL Editor or via `supabase db push`
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- Helper Function: Check if current authenticated user is superadmin
-- Uses SECURITY DEFINER to avoid recursive RLS lookups on profiles.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_superadmin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND role = 'superadmin'
      AND account_status = 'active'
  );
$$;

-- ----------------------------------------------------------------------------
-- Helper Trigger: Auto-update updated_at timestamp
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 1. PROFILES
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  mobile TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'superadmin')),
  account_status TEXT NOT NULL DEFAULT 'active' CHECK (account_status IN ('active', 'suspended')),
  automation_suspended BOOLEAN NOT NULL DEFAULT FALSE,
  onboarding_completed BOOLEAN NOT NULL DEFAULT FALSE,
  last_active_at TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_profiles_email ON public.profiles(email);
CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles(role);

CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 2. RESUMES & RESUME VERSIONS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.resumes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  original_file_path TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_size INTEGER NOT NULL DEFAULT 0,
  mime_type TEXT NOT NULL DEFAULT 'application/pdf',
  extracted_content TEXT NOT NULL DEFAULT '',
  structured_resume JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_primary BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_resumes_user_id ON public.resumes(user_id);

CREATE TRIGGER trg_resumes_updated_at
  BEFORE UPDATE ON public.resumes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. JOB PREFERENCES
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.job_preferences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  job_categories TEXT[] NOT NULL DEFAULT '{}',
  job_titles TEXT[] NOT NULL DEFAULT '{}',
  skills TEXT[] NOT NULL DEFAULT '{}',
  dream_companies TEXT[] NOT NULL DEFAULT '{}',
  priority_companies TEXT[] NOT NULL DEFAULT '{}',
  search_only_dream_companies BOOLEAN NOT NULL DEFAULT FALSE,
  excluded_companies TEXT[] NOT NULL DEFAULT '{}',
  excluded_categories TEXT[] NOT NULL DEFAULT '{}',
  preferred_locations JSONB NOT NULL DEFAULT '[]'::jsonb,
  remote_preference TEXT NOT NULL DEFAULT 'any' CHECK (remote_preference IN ('any', 'remote', 'hybrid', 'onsite', 'international')),
  experience_level TEXT NOT NULL DEFAULT 'Mid-Level',
  minimum_salary NUMERIC,
  maximum_salary NUMERIC,
  currency TEXT NOT NULL DEFAULT 'USD',
  salary_negotiable BOOLEAN NOT NULL DEFAULT TRUE,
  employment_types TEXT[] NOT NULL DEFAULT ARRAY['Full-time'],
  notice_period TEXT NOT NULL DEFAULT 'Immediate',
  custom_prompt TEXT NOT NULL DEFAULT '',
  daily_application_limit INTEGER NOT NULL DEFAULT 10 CHECK (daily_application_limit BETWEEN 1 AND 50),
  min_match_score INTEGER NOT NULL DEFAULT 65 CHECK (min_match_score BETWEEN 0 AND 100),
  auto_search_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  auto_prepare_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  auto_apply_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  agent_active BOOLEAN NOT NULL DEFAULT FALSE,
  preferred_timezone TEXT NOT NULL DEFAULT 'UTC',
  search_schedule_time TEXT NOT NULL DEFAULT '07:00',
  last_run_at TIMESTAMPTZ,
  next_run_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_job_preferences_user_id ON public.job_preferences(user_id);
CREATE INDEX IF NOT EXISTS idx_job_preferences_agent_active ON public.job_preferences(agent_active) WHERE agent_active = TRUE;

CREATE TRIGGER trg_job_preferences_updated_at
  BEFORE UPDATE ON public.job_preferences
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. JOBS (Shared catalog of real discovered opportunities)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source TEXT NOT NULL,
  source_job_id TEXT NOT NULL,
  normalized_url TEXT NOT NULL,
  title TEXT NOT NULL,
  company TEXT NOT NULL,
  company_website TEXT,
  company_logo TEXT,
  description TEXT NOT NULL DEFAULT '',
  requirements TEXT[] NOT NULL DEFAULT '{}',
  location TEXT NOT NULL DEFAULT 'Remote',
  country TEXT,
  is_remote BOOLEAN NOT NULL DEFAULT FALSE,
  salary TEXT,
  salary_min NUMERIC,
  salary_max NUMERIC,
  salary_currency TEXT DEFAULT 'USD',
  job_type TEXT NOT NULL DEFAULT 'Full-time',
  experience TEXT,
  application_url TEXT NOT NULL,
  application_method TEXT NOT NULL DEFAULT 'external_redirect' CHECK (application_method IN ('official_api', 'browser_extension', 'external_redirect')),
  posted_at TIMESTAMPTZ,
  discovered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'closed')),
  raw_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT uq_jobs_source_job_id UNIQUE (source, source_job_id),
  CONSTRAINT uq_jobs_normalized_url UNIQUE (normalized_url)
);

CREATE INDEX IF NOT EXISTS idx_jobs_company ON public.jobs(LOWER(company));
CREATE INDEX IF NOT EXISTS idx_jobs_title ON public.jobs(LOWER(title));
CREATE INDEX IF NOT EXISTS idx_jobs_status ON public.jobs(status);
CREATE INDEX IF NOT EXISTS idx_jobs_discovered_at ON public.jobs(discovered_at DESC);
CREATE INDEX IF NOT EXISTS idx_jobs_posted_at ON public.jobs(posted_at DESC);

-- ----------------------------------------------------------------------------
-- 5. RESUME VERSIONS (Job-tailored resumes)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.resume_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  base_resume_id UUID REFERENCES public.resumes(id) ON DELETE SET NULL,
  job_id UUID REFERENCES public.jobs(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  structured_resume JSONB NOT NULL DEFAULT '{}'::jsonb,
  rendered_markdown TEXT NOT NULL DEFAULT '',
  recommendations TEXT[] NOT NULL DEFAULT '{}',
  storage_path TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_resume_versions_user_id ON public.resume_versions(user_id);

-- ----------------------------------------------------------------------------
-- 6. JOB MATCHES
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.job_matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  job_id UUID NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  match_score INTEGER NOT NULL CHECK (match_score BETWEEN 0 AND 100),
  skills_score INTEGER NOT NULL DEFAULT 0,
  experience_score INTEGER NOT NULL DEFAULT 0,
  education_score INTEGER NOT NULL DEFAULT 0,
  location_score INTEGER NOT NULL DEFAULT 0,
  salary_score INTEGER NOT NULL DEFAULT 0,
  is_dream_company BOOLEAN NOT NULL DEFAULT FALSE,
  match_explanation TEXT NOT NULL DEFAULT '',
  matched_skills TEXT[] NOT NULL DEFAULT '{}',
  missing_skills TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_job_matches_user_job UNIQUE (user_id, job_id)
);

CREATE INDEX IF NOT EXISTS idx_job_matches_user_score ON public.job_matches(user_id, match_score DESC);
CREATE INDEX IF NOT EXISTS idx_job_matches_dream ON public.job_matches(user_id, is_dream_company);

CREATE TRIGGER trg_job_matches_updated_at
  BEFORE UPDATE ON public.job_matches
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 7. APPLICATIONS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  job_id UUID NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  resume_version_id UUID REFERENCES public.resume_versions(id) ON DELETE SET NULL,
  resume_version_path TEXT,
  cover_letter TEXT NOT NULL DEFAULT '',
  prepared_answers JSONB NOT NULL DEFAULT '[]'::jsonb,
  application_status TEXT NOT NULL DEFAULT 'Discovered' CHECK (
    application_status IN (
      'Discovered',
      'Analysing',
      'Matched',
      'Preparing',
      'Awaiting Approval',
      'Ready to Apply',
      'Applying',
      'Applied',
      'Application Failed',
      'Manual Action Required',
      'Interview',
      'Rejected',
      'Withdrawn',
      'Offer Received'
    )
  ),
  submission_method TEXT NOT NULL DEFAULT 'external_redirect' CHECK (submission_method IN ('official_api', 'browser_extension', 'external_redirect')),
  submission_reference TEXT,
  confirmation_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  submitted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_applications_user_job UNIQUE (user_id, job_id)
);

CREATE INDEX IF NOT EXISTS idx_applications_user_status ON public.applications(user_id, application_status);
CREATE INDEX IF NOT EXISTS idx_applications_submitted_at ON public.applications(user_id, submitted_at DESC);

CREATE TRIGGER trg_applications_updated_at
  BEFORE UPDATE ON public.applications
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 8. APPLICATION LOGS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.application_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES public.applications(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  event TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_application_logs_app ON public.application_logs(application_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_application_logs_user ON public.application_logs(user_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 9. TELEGRAM CONNECTIONS & LINK TOKENS & REPORTS & NOTIFICATION PREFERENCES
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.telegram_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  telegram_chat_id TEXT,
  telegram_username TEXT,
  telegram_first_name TEXT,
  connected BOOLEAN NOT NULL DEFAULT FALSE,
  connected_at TIMESTAMPTZ,
  disconnected_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_telegram_connections_chat_id ON public.telegram_connections(telegram_chat_id);

CREATE TRIGGER trg_telegram_connections_updated_at
  BEFORE UPDATE ON public.telegram_connections
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.telegram_link_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_telegram_link_tokens_hash ON public.telegram_link_tokens(token_hash);

CREATE TABLE IF NOT EXISTS public.telegram_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  report_date DATE NOT NULL DEFAULT CURRENT_DATE,
  report_type TEXT NOT NULL DEFAULT 'daily' CHECK (report_type IN ('daily', 'instant', 'command', 'welcome', 'test', 'error')),
  report_content TEXT NOT NULL,
  delivery_status TEXT NOT NULL DEFAULT 'pending' CHECK (delivery_status IN ('pending', 'sent', 'failed')),
  error_message TEXT,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_telegram_reports_user_date ON public.telegram_reports(user_id, report_date DESC);

CREATE TABLE IF NOT EXISTS public.notification_preferences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  telegram_daily_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  report_time TEXT NOT NULL DEFAULT '20:00',
  timezone TEXT NOT NULL DEFAULT 'UTC',
  include_job_details BOOLEAN NOT NULL DEFAULT TRUE,
  include_failed_apps BOOLEAN NOT NULL DEFAULT TRUE,
  include_dream_companies BOOLEAN NOT NULL DEFAULT TRUE,
  include_stats BOOLEAN NOT NULL DEFAULT TRUE,
  instant_alerts_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_notification_preferences_updated_at
  BEFORE UPDATE ON public.notification_preferences
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 10. AI TASKS & AI USAGE
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  task_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'failed', 'retrying', 'dead_letter', 'cancelled')),
  idempotency_key TEXT UNIQUE,
  input_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  result_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  max_retries INTEGER NOT NULL DEFAULT 3,
  scheduled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  locked_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_tasks_user_created ON public.ai_tasks(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_tasks_status_sched ON public.ai_tasks(status, scheduled_at);

CREATE TABLE IF NOT EXISTS public.ai_usage (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  provider TEXT NOT NULL CHECK (provider IN ('openrouter', 'groq', 'gemini')),
  model TEXT NOT NULL,
  operation TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  cached BOOLEAN NOT NULL DEFAULT FALSE,
  success BOOLEAN NOT NULL DEFAULT TRUE,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_user_created ON public.ai_usage(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_usage_provider_created ON public.ai_usage(provider, created_at DESC);

-- ----------------------------------------------------------------------------
-- 11. ADMIN SETTINGS, JOB SOURCE CONFIGS, PROVIDER HEALTH, AUDIT LOGS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.admin_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  setting_key TEXT NOT NULL UNIQUE,
  setting_value JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_secret BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.job_source_configs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_key TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  rate_limit_per_min INTEGER NOT NULL DEFAULT 20,
  max_jobs_per_run INTEGER NOT NULL DEFAULT 40,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_sync_at TIMESTAMPTZ,
  last_error TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.provider_health (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL UNIQUE CHECK (provider IN ('openrouter', 'groq', 'gemini')),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  priority INTEGER NOT NULL DEFAULT 1,
  default_model TEXT NOT NULL,
  daily_request_limit INTEGER NOT NULL DEFAULT 500,
  status TEXT NOT NULL DEFAULT 'unconfigured' CHECK (status IN ('healthy', 'degraded', 'down', 'unconfigured')),
  last_checked_at TIMESTAMPTZ,
  avg_latency_ms INTEGER NOT NULL DEFAULT 0,
  error_count_today INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  resource_type TEXT,
  resource_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON public.audit_logs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON public.audit_logs(created_at DESC);

-- ----------------------------------------------------------------------------
-- SEED DEFAULT JOB SOURCES, PROVIDER HEALTH & GLOBAL SETTINGS
-- ----------------------------------------------------------------------------
INSERT INTO public.job_source_configs (source_key, display_name, enabled, rate_limit_per_min, max_jobs_per_run)
VALUES
  ('remotive', 'Remotive Official Public API', TRUE, 15, 30),
  ('arbeitnow', 'Arbeitnow Job Board API', TRUE, 20, 30),
  ('themuse', 'The Muse Public Jobs API', TRUE, 20, 25),
  ('greenhouse', 'Greenhouse Employer Career Boards', TRUE, 30, 40),
  ('lever', 'Lever Employer Career Boards', TRUE, 30, 40),
  ('adzuna', 'Adzuna Jobs API (Requires API Key)', FALSE, 15, 25),
  ('usajobs', 'USAJOBS Official Government API (Requires Key)', FALSE, 15, 25)
ON CONFLICT (source_key) DO NOTHING;

INSERT INTO public.provider_health (provider, enabled, priority, default_model, daily_request_limit, status)
VALUES
  ('groq', TRUE, 1, 'llama-3.3-70b-versatile', 1000, 'unconfigured'),
  ('gemini', TRUE, 2, 'gemini-2.5-flash', 1000, 'unconfigured'),
  ('openrouter', TRUE, 3, 'meta-llama/llama-3.3-70b-instruct:free', 500, 'unconfigured')
ON CONFLICT (provider) DO NOTHING;

INSERT INTO public.admin_settings (setting_key, setting_value, is_secret)
VALUES
  ('global_automation', '{"global_pause": false, "auto_apply_globally_enabled": true, "resume_generation_enabled": true, "default_daily_app_limit": 10, "max_daily_app_limit": 25, "min_match_score": 65, "daily_ai_limit_per_user": 100, "search_interval_hours": 24, "max_jobs_discovered_per_run": 80}'::jsonb, FALSE),
  ('telegram_config', '{"enabled": false, "bot_username": "", "webhook_configured": false, "last_webhook_activity": null}'::jsonb, FALSE)
ON CONFLICT (setting_key) DO NOTHING;

-- ----------------------------------------------------------------------------
-- TRIGGER: Auto-provision user rows on auth.users signup
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, email, mobile, role)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    COALESCE(NEW.email, ''),
    COALESCE(NEW.raw_user_meta_data->>'mobile', ''),
    'user'
  )
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.job_preferences (user_id)
  VALUES (NEW.id)
  ON CONFLICT (user_id) DO NOTHING;

  INSERT INTO public.notification_preferences (user_id)
  VALUES (NEW.id)
  ON CONFLICT (user_id) DO NOTHING;

  INSERT INTO public.telegram_connections (user_id, connected)
  VALUES (NEW.id, FALSE)
  ON CONFLICT (user_id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ----------------------------------------------------------------------------
-- ROW LEVEL SECURITY (RLS)
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resumes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resume_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.application_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.telegram_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.telegram_link_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.telegram_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_source_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_health ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- Profiles
CREATE POLICY "Users can view own profile" ON public.profiles
  FOR SELECT USING (auth.uid() = id OR public.is_superadmin());
CREATE POLICY "Users can update own profile fields" ON public.profiles
  FOR UPDATE USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);
CREATE POLICY "Superadmin full access to profiles" ON public.profiles
  FOR ALL USING (public.is_superadmin());

-- Resumes
CREATE POLICY "Users manage own resumes" ON public.resumes
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Superadmin reads resumes metadata" ON public.resumes
  FOR SELECT USING (public.is_superadmin());

-- Resume Versions
CREATE POLICY "Users manage own resume versions" ON public.resume_versions
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Job Preferences
CREATE POLICY "Users manage own job preferences" ON public.job_preferences
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Superadmin reads job preferences" ON public.job_preferences
  FOR SELECT USING (public.is_superadmin());

-- Jobs (authenticated users can read discovered jobs; server service_role writes them)
CREATE POLICY "Authenticated users can read jobs" ON public.jobs
  FOR SELECT USING (auth.role() = 'authenticated' OR public.is_superadmin());

-- Job Matches
CREATE POLICY "Users read own job matches" ON public.job_matches
  FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users insert/update own job matches" ON public.job_matches
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Applications
CREATE POLICY "Users manage own applications" ON public.applications
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Superadmin reads applications" ON public.applications
  FOR SELECT USING (public.is_superadmin());

-- Application Logs
CREATE POLICY "Users read own application logs" ON public.application_logs
  FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users insert own application logs" ON public.application_logs
  FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Superadmin reads application logs" ON public.application_logs
  FOR SELECT USING (public.is_superadmin());

-- Telegram Connections
CREATE POLICY "Users manage own telegram connection" ON public.telegram_connections
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Superadmin reads telegram connections" ON public.telegram_connections
  FOR SELECT USING (public.is_superadmin());

-- Telegram Link Tokens (Users can insert/read own; server validates via service role)
CREATE POLICY "Users manage own link tokens" ON public.telegram_link_tokens
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Telegram Reports
CREATE POLICY "Users read own telegram reports" ON public.telegram_reports
  FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Superadmin reads telegram reports" ON public.telegram_reports
  FOR SELECT USING (public.is_superadmin());

-- Notification Preferences
CREATE POLICY "Users manage own notification preferences" ON public.notification_preferences
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- AI Tasks
CREATE POLICY "Users read own ai tasks" ON public.ai_tasks
  FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users create own ai tasks" ON public.ai_tasks
  FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Superadmin manages ai tasks" ON public.ai_tasks
  FOR ALL USING (public.is_superadmin());

-- AI Usage
CREATE POLICY "Users read own ai usage" ON public.ai_usage
  FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Superadmin reads all ai usage" ON public.ai_usage
  FOR SELECT USING (public.is_superadmin());

-- Admin Settings (STRICT: never readable by normal users, secrets only via server service_role)
CREATE POLICY "Only superadmin reads non-secret admin settings" ON public.admin_settings
  FOR SELECT USING (public.is_superadmin() AND is_secret = FALSE);

-- Job Source Configs (read-only for authenticated, managed by superadmin/server)
CREATE POLICY "Authenticated read job source configs" ON public.job_source_configs
  FOR SELECT USING (auth.role() = 'authenticated' OR public.is_superadmin());
CREATE POLICY "Superadmin manages job source configs" ON public.job_source_configs
  FOR ALL USING (public.is_superadmin());

-- Provider Health (superadmin only)
CREATE POLICY "Superadmin reads provider health" ON public.provider_health
  FOR SELECT USING (public.is_superadmin());

-- Audit Logs
CREATE POLICY "Users read own audit logs" ON public.audit_logs
  FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Superadmin reads all audit logs" ON public.audit_logs
  FOR SELECT USING (public.is_superadmin());

-- ----------------------------------------------------------------------------
-- PRIVATE STORAGE BUCKETS (Resumes & Tailored Resume Versions)
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('resumes', 'resumes', FALSE, 10485760, ARRAY['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']),
  ('resume-versions', 'resume-versions', FALSE, 10485760, ARRAY['application/pdf', 'text/markdown', 'text/plain'])
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "Users upload own resumes" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id IN ('resumes', 'resume-versions')
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

CREATE POLICY "Users read own resumes" ON storage.objects
  FOR SELECT USING (
    bucket_id IN ('resumes', 'resume-versions')
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

CREATE POLICY "Users update own resumes" ON storage.objects
  FOR UPDATE USING (
    bucket_id IN ('resumes', 'resume-versions')
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

CREATE POLICY "Users delete own resumes" ON storage.objects
  FOR DELETE USING (
    bucket_id IN ('resumes', 'resume-versions')
    AND auth.uid()::text = (storage.foldername(name))[1]
  );
