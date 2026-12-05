-- ============================================================================
-- BENZWELL AI — Migration 003: Helper Functions, Role Guards & Row Level Security
-- Run AFTER 001_initial_schema.sql and 002_storage_setup.sql.
-- All tables referenced below are guaranteed to exist.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Helper Function: Check if current authenticated user is an active superadmin.
-- Created AFTER public.profiles exists to avoid 42P01 relation errors.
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
-- Trigger Guard: Prevent non-superadmin users from escalating their own role
-- or bypassing account/automation suspension via client API updates.
-- Service-role (auth.uid() IS NULL) and active superadmins can modify these fields.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_role_self_escalation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_superadmin() THEN
    NEW.role := OLD.role;
    NEW.account_status := OLD.account_status;
    NEW.automation_suspended := OLD.automation_suspended;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_prevent_escalation ON public.profiles;
CREATE TRIGGER trg_profiles_prevent_escalation
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.prevent_role_self_escalation();

-- ----------------------------------------------------------------------------
-- Enable Row Level Security on all application tables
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

-- ----------------------------------------------------------------------------
-- RLS Policies (Idempotent: drop before create)
-- ----------------------------------------------------------------------------

-- Profiles
DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
CREATE POLICY "Users can view own profile" ON public.profiles
  FOR SELECT USING (auth.uid() = id OR public.is_superadmin());

DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
CREATE POLICY "Users can insert own profile" ON public.profiles
  FOR INSERT WITH CHECK (
    auth.uid() = id
    AND role = 'user'
    AND account_status = 'active'
    AND automation_suspended = FALSE
  );

DROP POLICY IF EXISTS "Users can update own profile fields" ON public.profiles;
CREATE POLICY "Users can update own profile fields" ON public.profiles
  FOR UPDATE USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Superadmin full access to profiles" ON public.profiles;
CREATE POLICY "Superadmin full access to profiles" ON public.profiles
  FOR ALL USING (public.is_superadmin());

-- Resumes
DROP POLICY IF EXISTS "Users manage own resumes" ON public.resumes;
CREATE POLICY "Users manage own resumes" ON public.resumes
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Superadmin reads resumes metadata" ON public.resumes;
CREATE POLICY "Superadmin reads resumes metadata" ON public.resumes
  FOR SELECT USING (public.is_superadmin());

-- Resume Versions
DROP POLICY IF EXISTS "Users manage own resume versions" ON public.resume_versions;
CREATE POLICY "Users manage own resume versions" ON public.resume_versions
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Job Preferences
DROP POLICY IF EXISTS "Users manage own job preferences" ON public.job_preferences;
CREATE POLICY "Users manage own job preferences" ON public.job_preferences
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Superadmin reads job preferences" ON public.job_preferences;
CREATE POLICY "Superadmin reads job preferences" ON public.job_preferences
  FOR SELECT USING (public.is_superadmin());

-- Jobs
DROP POLICY IF EXISTS "Authenticated users can read jobs" ON public.jobs;
CREATE POLICY "Authenticated users can read jobs" ON public.jobs
  FOR SELECT USING (auth.role() = 'authenticated' OR public.is_superadmin());

-- Job Matches
DROP POLICY IF EXISTS "Users read own job matches" ON public.job_matches;
CREATE POLICY "Users read own job matches" ON public.job_matches
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users insert/update own job matches" ON public.job_matches;
CREATE POLICY "Users insert/update own job matches" ON public.job_matches
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Applications
DROP POLICY IF EXISTS "Users manage own applications" ON public.applications;
CREATE POLICY "Users manage own applications" ON public.applications
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Superadmin reads applications" ON public.applications;
CREATE POLICY "Superadmin reads applications" ON public.applications
  FOR SELECT USING (public.is_superadmin());

-- Application Logs
DROP POLICY IF EXISTS "Users read own application logs" ON public.application_logs;
CREATE POLICY "Users read own application logs" ON public.application_logs
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users insert own application logs" ON public.application_logs;
CREATE POLICY "Users insert own application logs" ON public.application_logs
  FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Superadmin reads application logs" ON public.application_logs;
CREATE POLICY "Superadmin reads application logs" ON public.application_logs
  FOR SELECT USING (public.is_superadmin());

-- Telegram Connections
DROP POLICY IF EXISTS "Users manage own telegram connection" ON public.telegram_connections;
CREATE POLICY "Users manage own telegram connection" ON public.telegram_connections
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Superadmin reads telegram connections" ON public.telegram_connections;
CREATE POLICY "Superadmin reads telegram connections" ON public.telegram_connections
  FOR SELECT USING (public.is_superadmin());

-- Telegram Link Tokens
DROP POLICY IF EXISTS "Users manage own link tokens" ON public.telegram_link_tokens;
CREATE POLICY "Users manage own link tokens" ON public.telegram_link_tokens
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Telegram Reports
DROP POLICY IF EXISTS "Users read own telegram reports" ON public.telegram_reports;
CREATE POLICY "Users read own telegram reports" ON public.telegram_reports
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Superadmin reads telegram reports" ON public.telegram_reports;
CREATE POLICY "Superadmin reads telegram reports" ON public.telegram_reports
  FOR SELECT USING (public.is_superadmin());

-- Notification Preferences
DROP POLICY IF EXISTS "Users manage own notification preferences" ON public.notification_preferences;
CREATE POLICY "Users manage own notification preferences" ON public.notification_preferences
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- AI Tasks
DROP POLICY IF EXISTS "Users read own ai tasks" ON public.ai_tasks;
CREATE POLICY "Users read own ai tasks" ON public.ai_tasks
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users create own ai tasks" ON public.ai_tasks;
CREATE POLICY "Users create own ai tasks" ON public.ai_tasks
  FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Superadmin manages ai tasks" ON public.ai_tasks;
CREATE POLICY "Superadmin manages ai tasks" ON public.ai_tasks
  FOR ALL USING (public.is_superadmin());

-- AI Usage
DROP POLICY IF EXISTS "Users read own ai usage" ON public.ai_usage;
CREATE POLICY "Users read own ai usage" ON public.ai_usage
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Superadmin reads all ai usage" ON public.ai_usage;
CREATE POLICY "Superadmin reads all ai usage" ON public.ai_usage
  FOR SELECT USING (public.is_superadmin());

-- Admin Settings (STRICT: secrets only readable via server service_role)
DROP POLICY IF EXISTS "Only superadmin reads non-secret admin settings" ON public.admin_settings;
CREATE POLICY "Only superadmin reads non-secret admin settings" ON public.admin_settings
  FOR SELECT USING (public.is_superadmin() AND is_secret = FALSE);

-- Job Source Configs
DROP POLICY IF EXISTS "Authenticated read job source configs" ON public.job_source_configs;
CREATE POLICY "Authenticated read job source configs" ON public.job_source_configs
  FOR SELECT USING (auth.role() = 'authenticated' OR public.is_superadmin());

DROP POLICY IF EXISTS "Superadmin manages job source configs" ON public.job_source_configs;
CREATE POLICY "Superadmin manages job source configs" ON public.job_source_configs
  FOR ALL USING (public.is_superadmin());

-- Provider Health
DROP POLICY IF EXISTS "Superadmin reads provider health" ON public.provider_health;
CREATE POLICY "Superadmin reads provider health" ON public.provider_health
  FOR SELECT USING (public.is_superadmin());

-- Audit Logs
DROP POLICY IF EXISTS "Users read own audit logs" ON public.audit_logs;
CREATE POLICY "Users read own audit logs" ON public.audit_logs
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Superadmin reads all audit logs" ON public.audit_logs;
CREATE POLICY "Superadmin reads all audit logs" ON public.audit_logs
  FOR SELECT USING (public.is_superadmin());

-- ----------------------------------------------------------------------------
-- OPTIONAL TRUSTED SUPERADMIN PROMOTION (Run manually after creating the user
-- in Supabase Auth Dashboard for info@benzwell.in):
--
-- UPDATE public.profiles
-- SET role = 'superadmin', account_status = 'active', onboarding_completed = TRUE
-- WHERE LOWER(email) = 'info@benzwell.in';
-- ----------------------------------------------------------------------------
