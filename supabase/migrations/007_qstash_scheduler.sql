-- ============================================================================
-- BENZWELL AI — Migration 007: Upstash QStash Central Scheduler & Per-User
-- Timezone-Aware Daily Job Execution Engine
-- Non-destructive, idempotent SQL migration safe for Supabase SQL Editor.
-- ============================================================================

-- 1. USER JOB SCHEDULES (Per-user daily search schedule & timezone)
CREATE TABLE IF NOT EXISTS public.user_job_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  scheduled_time TEXT NOT NULL DEFAULT '08:00',
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  next_run_at TIMESTAMPTZ,
  last_run_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_job_schedules_enabled_next
  ON public.user_job_schedules(enabled, next_run_at);

DROP TRIGGER IF EXISTS trg_user_job_schedules_updated_at ON public.user_job_schedules;
CREATE TRIGGER trg_user_job_schedules_updated_at
  BEFORE UPDATE ON public.user_job_schedules
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.user_job_schedules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own job schedule" ON public.user_job_schedules;
CREATE POLICY "Users manage own job schedule"
  ON public.user_job_schedules
  FOR ALL
  USING (auth.uid() = user_id OR public.is_superadmin())
  WITH CHECK (auth.uid() = user_id OR public.is_superadmin());

-- Backfill user_job_schedules from existing job_preferences non-destructively
INSERT INTO public.user_job_schedules (user_id, enabled, scheduled_time, timezone, next_run_at, last_run_at)
SELECT
  jp.user_id,
  (jp.agent_active AND jp.auto_search_enabled),
  COALESCE(NULLIF(trim(jp.search_schedule_time), ''), '08:00'),
  COALESCE(NULLIF(trim(jp.preferred_timezone), ''), 'Asia/Kolkata'),
  jp.next_run_at,
  jp.last_run_at
FROM public.job_preferences jp
ON CONFLICT (user_id) DO NOTHING;

-- Keep user_job_schedules automatically created on new profile insertion
CREATE OR REPLACE FUNCTION public.ensure_default_user_job_schedule()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.user_job_schedules (user_id, enabled, scheduled_time, timezone)
  VALUES (NEW.id, TRUE, '08:00', 'Asia/Kolkata')
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_create_job_schedule ON public.profiles;
CREATE TRIGGER trg_profiles_create_job_schedule
  AFTER INSERT ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.ensure_default_user_job_schedule();

-- 2. SCHEDULED JOB RUNS (Atomic unique lock per user & local calendar date)
CREATE TABLE IF NOT EXISTS public.scheduled_job_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  execution_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'running', 'completed', 'failed')),
  trigger_source TEXT NOT NULL DEFAULT 'qstash_trigger',
  idempotency_key TEXT NOT NULL UNIQUE,
  qstash_message_id TEXT,
  locked_by TEXT,
  locked_until TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  jobs_discovered INTEGER NOT NULL DEFAULT 0,
  relevant_jobs INTEGER NOT NULL DEFAULT 0,
  applications_submitted INTEGER NOT NULL DEFAULT 0,
  applications_prepared INTEGER NOT NULL DEFAULT 0,
  applications_failed INTEGER NOT NULL DEFAULT 0,
  telegram_report_sent BOOLEAN NOT NULL DEFAULT FALSE,
  error_message TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_scheduled_job_runs_user_date UNIQUE (user_id, execution_date)
);

CREATE INDEX IF NOT EXISTS idx_scheduled_job_runs_date_status
  ON public.scheduled_job_runs(execution_date DESC, status);
CREATE INDEX IF NOT EXISTS idx_scheduled_job_runs_user_created
  ON public.scheduled_job_runs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_scheduled_job_runs_status_lock
  ON public.scheduled_job_runs(status, locked_until);

DROP TRIGGER IF EXISTS trg_scheduled_job_runs_updated_at ON public.scheduled_job_runs;
CREATE TRIGGER trg_scheduled_job_runs_updated_at
  BEFORE UPDATE ON public.scheduled_job_runs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.scheduled_job_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users view own scheduled runs" ON public.scheduled_job_runs;
CREATE POLICY "Users view own scheduled runs"
  ON public.scheduled_job_runs
  FOR SELECT
  USING (auth.uid() = user_id OR public.is_superadmin());

-- 3. SCHEDULER HEARTBEAT (Central QStash tick & health telemetry)
CREATE TABLE IF NOT EXISTS public.scheduler_heartbeat (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  last_triggered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status TEXT NOT NULL DEFAULT 'ok'
    CHECK (status IN ('ok', 'partial', 'error', 'paused')),
  processed_users INTEGER NOT NULL DEFAULT 0,
  queued_users INTEGER NOT NULL DEFAULT 0,
  recovered_users INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'qstash',
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scheduler_heartbeat_triggered
  ON public.scheduler_heartbeat(last_triggered_at DESC);

ALTER TABLE public.scheduler_heartbeat ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Superadmins view scheduler heartbeat" ON public.scheduler_heartbeat;
CREATE POLICY "Superadmins view scheduler heartbeat"
  ON public.scheduler_heartbeat
  FOR SELECT
  USING (public.is_superadmin());

-- 4. JOB EXECUTION LOGS (Per-run step audit trail)
CREATE TABLE IF NOT EXISTS public.job_execution_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  execution_id UUID NOT NULL REFERENCES public.scheduled_job_runs(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  message TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_job_execution_logs_exec
  ON public.job_execution_logs(execution_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_job_execution_logs_user
  ON public.job_execution_logs(user_id, created_at DESC);

ALTER TABLE public.job_execution_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users view own execution logs" ON public.job_execution_logs;
CREATE POLICY "Users view own execution logs"
  ON public.job_execution_logs
  FOR SELECT
  USING (auth.uid() = user_id OR public.is_superadmin());

-- 5. ATOMIC LOCKING RPC for /api/scheduler/execute
CREATE OR REPLACE FUNCTION public.claim_scheduled_job_run(
  p_run_id UUID,
  p_worker_id TEXT,
  p_lease_seconds INTEGER DEFAULT 180
)
RETURNS SETOF public.scheduled_job_runs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.scheduled_job_runs%ROWTYPE;
BEGIN
  SELECT *
  INTO v_row
  FROM public.scheduled_job_runs
  WHERE id = p_run_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_row.status = 'completed' THEN
    RETURN;
  END IF;

  IF v_row.status = 'running' AND v_row.locked_until IS NOT NULL AND v_row.locked_until > NOW() THEN
    RETURN;
  END IF;

  RETURN QUERY
  UPDATE public.scheduled_job_runs
  SET
    status = 'running',
    locked_by = p_worker_id,
    locked_until = NOW() + make_interval(secs => GREATEST(30, p_lease_seconds)),
    started_at = COALESCE(started_at, NOW()),
    retry_count = CASE WHEN v_row.status IN ('failed', 'running') THEN v_row.retry_count + 1 ELSE v_row.retry_count END,
    error_message = NULL
  WHERE id = p_run_id
  RETURNING *;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_scheduled_job_run(UUID, TEXT, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_scheduled_job_run(UUID, TEXT, INTEGER) TO service_role;

-- 6. Seed default QStash scheduler configuration in admin_settings
INSERT INTO public.admin_settings (setting_key, setting_value, is_secret)
VALUES (
  'qstash_scheduler',
  '{"schedule_id": null, "destination_url": null, "cron": "* * * * *", "paused": false, "last_registered_at": null}'::jsonb,
  FALSE
)
ON CONFLICT (setting_key) DO NOTHING;
