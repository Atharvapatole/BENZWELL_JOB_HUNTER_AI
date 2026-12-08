-- ============================================================================
-- Migration 009: BENZWELL AI Interview Coach — Live Avatar, Multilingual & Voice
-- Extends existing interview_sessions & Superadmin configuration cleanly.
-- ============================================================================

-- 1. Extend interview_sessions with Live Coach Avatar, Language, Configuration & Conversation History
ALTER TABLE public.interview_sessions
  ADD COLUMN IF NOT EXISTS coach_gender TEXT NOT NULL DEFAULT 'female'
    CHECK (coach_gender IN ('female', 'male')),
  ADD COLUMN IF NOT EXISTS language TEXT NOT NULL DEFAULT 'en',
  ADD COLUMN IF NOT EXISTS experience_level TEXT NOT NULL DEFAULT 'Intermediate'
    CHECK (experience_level IN ('Fresher', 'Entry-Level', 'Intermediate', 'Experienced')),
  ADD COLUMN IF NOT EXISTS setup_difficulty TEXT NOT NULL DEFAULT 'Medium'
    CHECK (setup_difficulty IN ('Easy', 'Medium', 'Hard')),
  ADD COLUMN IF NOT EXISTS setup_interview_type TEXT NOT NULL DEFAULT 'General'
    CHECK (setup_interview_type IN ('HR', 'Technical', 'Behavioral', 'General', 'Custom')),
  ADD COLUMN IF NOT EXISTS custom_topic TEXT,
  ADD COLUMN IF NOT EXISTS live_state TEXT NOT NULL DEFAULT 'INITIALIZING'
    CHECK (live_state IN (
      'INITIALIZING',
      'READY',
      'COACH_SPEAKING',
      'WAITING_FOR_USER',
      'USER_SPEAKING',
      'TRANSCRIBING',
      'AI_THINKING',
      'FOLLOW_UP',
      'INTERVIEW_COMPLETED',
      'ERROR'
    )),
  ADD COLUMN IF NOT EXISTS interview_stage TEXT NOT NULL DEFAULT 'greeting',
  ADD COLUMN IF NOT EXISTS current_question_number INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS conversation_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS config_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 2. Extend interview_coach_config in admin_settings cleanly (preserve existing booleans/limits)
INSERT INTO public.admin_settings (setting_key, setting_value, is_secret)
VALUES (
  'interview_coach_config',
  '{
    "enabled": true,
    "auto_prep_enabled": true,
    "default_question_count": 10,
    "max_question_count": 35,
    "max_session_duration_minutes": 60,
    "voice_enabled": true,
    "telegram_notifications_enabled": true,
    "reminders_enabled": true,
    "tts_provider": "browser_speech",
    "stt_provider": "browser_speech",
    "avatar_provider": "benzwell_live_2d",
    "default_voice_female": "Natural Female Interviewer",
    "default_voice_male": "Natural Male Interviewer",
    "supported_languages": ["en","hi","mr","es","fr","de","pt","ar","ja","zh","bn","ta","te"],
    "default_duration_minutes": 15,
    "voice_rate": 1.0,
    "voice_pitch": 1.0,
    "preferred_ai_model": ""
  }'::jsonb,
  FALSE
)
ON CONFLICT (setting_key) DO UPDATE
SET setting_value = COALESCE(public.admin_settings.setting_value, '{}'::jsonb) || jsonb_build_object(
  'tts_provider', COALESCE(public.admin_settings.setting_value->>'tts_provider', 'browser_speech'),
  'stt_provider', COALESCE(public.admin_settings.setting_value->>'stt_provider', 'browser_speech'),
  'avatar_provider', COALESCE(public.admin_settings.setting_value->>'avatar_provider', 'benzwell_live_2d'),
  'default_voice_female', COALESCE(public.admin_settings.setting_value->>'default_voice_female', 'Natural Female Interviewer'),
  'default_voice_male', COALESCE(public.admin_settings.setting_value->>'default_voice_male', 'Natural Male Interviewer'),
  'supported_languages', COALESCE(public.admin_settings.setting_value->'supported_languages', '["en","hi","mr","es","fr","de","pt","ar","ja","zh","bn","ta","te"]'::jsonb),
  'default_duration_minutes', COALESCE((public.admin_settings.setting_value->>'default_duration_minutes')::int, 15),
  'voice_rate', COALESCE((public.admin_settings.setting_value->>'voice_rate')::numeric, 1.0),
  'voice_pitch', COALESCE((public.admin_settings.setting_value->>'voice_pitch')::numeric, 1.0),
  'preferred_ai_model', COALESCE(public.admin_settings.setting_value->>'preferred_ai_model', '')
);
