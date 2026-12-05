-- ============================================================================
-- BENZWELL AI — Migration 004: Dynamic AI Model Catalogue, Health & Routing
-- Run AFTER 001_initial_schema.sql, 002_storage_setup.sql, 003_security_policies.sql
-- Safe & non-destructive: preserves existing provider keys and ai_usage logs.
-- ============================================================================

-- 1. Extend provider_health with live discovery metrics
ALTER TABLE public.provider_health
  ADD COLUMN IF NOT EXISTS last_discovery_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS available_models_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS free_models_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS failed_models_count INTEGER NOT NULL DEFAULT 0;

-- Clear legacy obsolete hardcoded defaults so dynamic discovery selects live models
UPDATE public.provider_health
SET default_model = ''
WHERE default_model IN (
  'llama-3.3-70b-versatile',
  'meta-llama/llama-3.3-70b-instruct:free'
);

-- 2. Extend ai_usage with HTTP status & fallback metadata
ALTER TABLE public.ai_usage
  ADD COLUMN IF NOT EXISTS http_status INTEGER,
  ADD COLUMN IF NOT EXISTS fallback_attempt INTEGER NOT NULL DEFAULT 0;

-- 3. Discovered AI Models Catalogue
CREATE TABLE IF NOT EXISTS public.ai_models (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL CHECK (provider IN ('openrouter', 'groq', 'gemini')),
  model_id TEXT NOT NULL,
  model_name TEXT NOT NULL,
  pricing_type TEXT NOT NULL DEFAULT 'free' CHECK (pricing_type IN ('free', 'free_tier', 'paid', 'dynamic')),
  prompt_price NUMERIC NOT NULL DEFAULT 0,
  completion_price NUMERIC NOT NULL DEFAULT 0,
  context_length INTEGER NOT NULL DEFAULT 0,
  supports_text BOOLEAN NOT NULL DEFAULT TRUE,
  supports_json BOOLEAN NOT NULL DEFAULT FALSE,
  supports_tools BOOLEAN NOT NULL DEFAULT FALSE,
  supports_vision BOOLEAN NOT NULL DEFAULT FALSE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  availability_status TEXT NOT NULL DEFAULT 'available' CHECK (
    availability_status IN ('available', 'unavailable', 'rate_limited', 'cooldown')
  ),
  cooldown_until TIMESTAMPTZ,
  success_count INTEGER NOT NULL DEFAULT 0,
  failure_count INTEGER NOT NULL DEFAULT 0,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  avg_latency_ms INTEGER NOT NULL DEFAULT 0,
  last_http_status INTEGER,
  last_error TEXT,
  last_checked_at TIMESTAMPTZ,
  last_success_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  discovered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_ai_models_provider_model UNIQUE (provider, model_id)
);

CREATE INDEX IF NOT EXISTS idx_ai_models_provider_status ON public.ai_models(provider, availability_status, enabled);
CREATE INDEX IF NOT EXISTS idx_ai_models_pricing ON public.ai_models(pricing_type, enabled);

DROP TRIGGER IF EXISTS trg_ai_models_updated_at ON public.ai_models;
CREATE TRIGGER trg_ai_models_updated_at
  BEFORE UPDATE ON public.ai_models
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. Task-Specific AI Routing Preferences
CREATE TABLE IF NOT EXISTS public.ai_task_preferences (
  task_key TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  selection_strategy TEXT NOT NULL CHECK (
    selection_strategy IN (
      'reliable_json',
      'strong_text',
      'creative_writing',
      'fast_structured',
      'deep_reasoning',
      'instruction_following'
    )
  ),
  preferred_provider TEXT CHECK (preferred_provider IS NULL OR preferred_provider IN ('openrouter', 'groq', 'gemini')),
  preferred_model_id TEXT,
  require_json BOOLEAN NOT NULL DEFAULT FALSE,
  require_tools BOOLEAN NOT NULL DEFAULT FALSE,
  require_vision BOOLEAN NOT NULL DEFAULT FALSE,
  min_context_length INTEGER NOT NULL DEFAULT 4096,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_ai_task_preferences_updated_at ON public.ai_task_preferences;
CREATE TRIGGER trg_ai_task_preferences_updated_at
  BEFORE UPDATE ON public.ai_task_preferences
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.ai_task_preferences (
  task_key,
  display_name,
  selection_strategy,
  require_json,
  min_context_length
)
VALUES
  ('resume_parsing', 'Resume Parsing & Extraction', 'reliable_json', TRUE, 8192),
  ('resume_customization', 'Resume Customization', 'strong_text', TRUE, 8192),
  ('cover_letter', 'Cover Letter Generation', 'creative_writing', TRUE, 4096),
  ('job_matching', 'Job Matching & Scoring', 'fast_structured', TRUE, 4096),
  ('job_analysis', 'Job Description Analysis', 'deep_reasoning', TRUE, 8192),
  ('application_answers', 'Application Answers', 'instruction_following', TRUE, 4096),
  ('job_search_assistance', 'Job Search Preference Parsing', 'fast_structured', TRUE, 4096),
  ('general', 'General AI Operations', 'instruction_following', FALSE, 4096)
ON CONFLICT (task_key) DO NOTHING;

-- 5. Default FREE MODE global routing configuration (FREE MODE ENABLED by default)
INSERT INTO public.admin_settings (setting_key, setting_value, is_secret)
VALUES
  (
    'ai_routing_config',
    '{"free_mode": true, "cooldown_minutes": 15, "auto_refresh_hours": 6, "max_consecutive_failures": 3}'::jsonb,
    FALSE
  )
ON CONFLICT (setting_key) DO NOTHING;

-- 6. RLS Policies for new tables
ALTER TABLE public.ai_models ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_task_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated users read ai models" ON public.ai_models;
CREATE POLICY "Authenticated users read ai models" ON public.ai_models
  FOR SELECT USING (auth.role() = 'authenticated' OR public.is_superadmin());

DROP POLICY IF EXISTS "Superadmin manages ai models" ON public.ai_models;
CREATE POLICY "Superadmin manages ai models" ON public.ai_models
  FOR ALL USING (public.is_superadmin());

DROP POLICY IF EXISTS "Authenticated users read ai task preferences" ON public.ai_task_preferences;
CREATE POLICY "Authenticated users read ai task preferences" ON public.ai_task_preferences
  FOR SELECT USING (auth.role() = 'authenticated' OR public.is_superadmin());

DROP POLICY IF EXISTS "Superadmin manages ai task preferences" ON public.ai_task_preferences;
CREATE POLICY "Superadmin manages ai task preferences" ON public.ai_task_preferences
  FOR ALL USING (public.is_superadmin());
