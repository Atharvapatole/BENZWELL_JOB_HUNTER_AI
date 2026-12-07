-- ============================================================================
-- BENZWELL AI — Migration 006: Intelligent Job Relevance, Durable Task Queue,
-- Timezone-Aware Daily Scheduler & Source Health Tracking
-- Non-destructive, idempotent SQL migration safe for Supabase SQL Editor.
-- ============================================================================

-- 1. Upgrade job_matches with 7-factor subscores, tier, eligibility, and structured explanations
ALTER TABLE public.job_matches
  ADD COLUMN IF NOT EXISTS title_score INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS description_score INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS match_tier TEXT NOT NULL DEFAULT 'possible',
  ADD COLUMN IF NOT EXISTS eligible BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS explanation_details JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_job_matches_user_eligible_score
  ON public.job_matches(user_id, eligible, match_score DESC);

-- 2. Enhance jobs with cross-source fingerprint for duplicate prevention
ALTER TABLE public.jobs
  ADD COLUMN IF NOT EXISTS fingerprint TEXT;

CREATE INDEX IF NOT EXISTS idx_jobs_fingerprint
  ON public.jobs(fingerprint)
  WHERE fingerprint IS NOT NULL;

-- 3. Enhance job_source_configs with source health, counts, and rate-limit tracking
ALTER TABLE public.job_source_configs
  ADD COLUMN IF NOT EXISTS last_success_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_job_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_jobs_fetched BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS consecutive_failures INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS rate_limited_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS health_status TEXT NOT NULL DEFAULT 'healthy';

-- 3b. Enhance telegram_reports to ensure telegram_message_id & 'unavailable' delivery_status
ALTER TABLE public.telegram_reports
  ADD COLUMN IF NOT EXISTS telegram_message_id TEXT;

ALTER TABLE public.telegram_reports
  DROP CONSTRAINT IF EXISTS telegram_reports_delivery_status_check;

ALTER TABLE public.telegram_reports
  ADD CONSTRAINT telegram_reports_delivery_status_check
  CHECK (delivery_status IN ('pending', 'sent', 'failed', 'unavailable'));

-- 4. Update default schedule preferences to 08:00 Asia/Kolkata (non-destructive)
ALTER TABLE public.job_preferences
  ALTER COLUMN preferred_timezone SET DEFAULT 'Asia/Kolkata',
  ALTER COLUMN search_schedule_time SET DEFAULT '08:00';

-- 5. Scheduler execution history (Cron & Catch-up tracking)
CREATE TABLE IF NOT EXISTS public.scheduler_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_date DATE NOT NULL,
  run_key TEXT NOT NULL UNIQUE,
  trigger_source TEXT NOT NULL DEFAULT 'vercel_cron',
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  status TEXT NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'completed', 'partial', 'failed', 'skipped')),
  eligible_users_count INTEGER NOT NULL DEFAULT 0,
  tasks_created_count INTEGER NOT NULL DEFAULT 0,
  tasks_completed_count INTEGER NOT NULL DEFAULT 0,
  tasks_failed_count INTEGER NOT NULL DEFAULT 0,
  reports_sent_count INTEGER NOT NULL DEFAULT 0,
  reports_failed_count INTEGER NOT NULL DEFAULT 0,
  is_catchup BOOLEAN NOT NULL DEFAULT FALSE,
  error_message TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scheduler_runs_date_status
  ON public.scheduler_runs(schedule_date DESC, status);
CREATE INDEX IF NOT EXISTS idx_scheduler_runs_created
  ON public.scheduler_runs(created_at DESC);

ALTER TABLE public.scheduler_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Superadmins view scheduler runs" ON public.scheduler_runs;
CREATE POLICY "Superadmins view scheduler runs"
  ON public.scheduler_runs
  FOR SELECT
  USING (public.is_superadmin());

-- 6. Durable per-user job discovery task queue (supports retries, backoff, lease locking)
CREATE TABLE IF NOT EXISTS public.job_discovery_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  scheduler_run_id UUID REFERENCES public.scheduler_runs(id) ON DELETE SET NULL,
  trigger_source TEXT NOT NULL DEFAULT 'manual',
  schedule_date DATE NOT NULL DEFAULT ((NOW() AT TIME ZONE 'Asia/Kolkata')::date),
  idempotency_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'retry_scheduled', 'needs_setup')),
  progress_step TEXT NOT NULL DEFAULT 'queued',
  progress_message TEXT NOT NULL DEFAULT 'Queued for processing',
  progress_percent INTEGER NOT NULL DEFAULT 0 CHECK (progress_percent BETWEEN 0 AND 100),
  retry_count INTEGER NOT NULL DEFAULT 0,
  max_retries INTEGER NOT NULL DEFAULT 3,
  next_retry_at TIMESTAMPTZ,
  locked_by TEXT,
  locked_at TIMESTAMPTZ,
  locked_until TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  discovered_count INTEGER NOT NULL DEFAULT 0,
  relevant_count INTEGER NOT NULL DEFAULT 0,
  excellent_count INTEGER NOT NULL DEFAULT 0,
  good_count INTEGER NOT NULL DEFAULT 0,
  dream_count INTEGER NOT NULL DEFAULT 0,
  source_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  report_sent BOOLEAN NOT NULL DEFAULT FALSE,
  report_error TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_job_discovery_tasks_queue
  ON public.job_discovery_tasks(status, next_retry_at, created_at);
CREATE INDEX IF NOT EXISTS idx_job_discovery_tasks_user
  ON public.job_discovery_tasks(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_job_discovery_tasks_date
  ON public.job_discovery_tasks(schedule_date DESC, status);

DROP TRIGGER IF EXISTS trg_job_discovery_tasks_updated_at ON public.job_discovery_tasks;
CREATE TRIGGER trg_job_discovery_tasks_updated_at
  BEFORE UPDATE ON public.job_discovery_tasks
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.job_discovery_tasks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users view own job discovery tasks" ON public.job_discovery_tasks;
CREATE POLICY "Users view own job discovery tasks"
  ON public.job_discovery_tasks
  FOR SELECT
  USING (auth.uid() = user_id OR public.is_superadmin());

-- 7. Atomic task claiming RPC using FOR UPDATE SKIP LOCKED (prevents duplicate concurrent execution)
CREATE OR REPLACE FUNCTION public.claim_next_discovery_task(
  p_worker_id TEXT,
  p_lease_seconds INTEGER DEFAULT 180
)
RETURNS SETOF public.job_discovery_tasks
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_task_id UUID;
BEGIN
  SELECT t.id
  INTO v_task_id
  FROM public.job_discovery_tasks t
  WHERE
    t.status = 'pending'
    OR (t.status = 'retry_scheduled' AND (t.next_retry_at IS NULL OR t.next_retry_at <= NOW()))
    OR (t.status = 'processing' AND t.locked_until IS NOT NULL AND t.locked_until < NOW())
  ORDER BY
    CASE WHEN t.status = 'pending' THEN 0 ELSE 1 END,
    COALESCE(t.next_retry_at, t.created_at) ASC
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  IF v_task_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  UPDATE public.job_discovery_tasks
  SET
    status = 'processing',
    locked_by = p_worker_id,
    locked_at = NOW(),
    locked_until = NOW() + make_interval(secs => GREATEST(30, p_lease_seconds)),
    started_at = COALESCE(started_at, NOW()),
    progress_step = 'loading_profile',
    progress_message = 'Loading uploaded resume and preferences...'
  WHERE id = v_task_id
  RETURNING *;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_next_discovery_task(TEXT, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_next_discovery_task(TEXT, INTEGER) TO service_role;

-- 8. Seed configurable Matching Weights and Daily Scheduler defaults
INSERT INTO public.admin_settings (setting_key, setting_value, is_secret)
VALUES
  (
    'matching_weights',
    '{"skills": 30, "title": 20, "experience": 15, "description": 15, "location": 10, "education": 5, "salary_employment": 5}'::jsonb,
    FALSE
  ),
  (
    'daily_scheduler',
    '{"enabled": true, "time": "08:00", "timezone": "Asia/Kolkata", "catchup_enabled": true, "cron_schedule_utc": "30 2 * * *"}'::jsonb,
    FALSE
  )
ON CONFLICT (setting_key) DO NOTHING;
