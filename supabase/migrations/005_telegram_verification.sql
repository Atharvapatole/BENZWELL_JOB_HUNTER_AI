-- ============================================================================
-- BENZWELL AI — Migration 005: Telegram Verification, Security & Atomic Linking
-- Non-destructive, idempotent SQL migration safe for Supabase SQL Editor.
-- ============================================================================

-- 1. Enhance telegram_connections with telegram_user_id, is_active, verified_at
ALTER TABLE public.telegram_connections
  ADD COLUMN IF NOT EXISTS telegram_user_id TEXT,
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_error TEXT;

-- Backfill existing active connections safely
UPDATE public.telegram_connections
SET
  is_active = TRUE,
  verified_at = COALESCE(verified_at, connected_at, NOW())
WHERE connected = TRUE
  AND telegram_chat_id IS NOT NULL
  AND is_active = FALSE;

-- Prevent a single Telegram account (chat or user ID) from linking to multiple active BENZWELL users
CREATE UNIQUE INDEX IF NOT EXISTS idx_telegram_connections_active_chat
  ON public.telegram_connections(telegram_chat_id)
  WHERE is_active = TRUE AND telegram_chat_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_telegram_connections_active_tg_user
  ON public.telegram_connections(telegram_user_id)
  WHERE is_active = TRUE AND telegram_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_telegram_connections_user_active
  ON public.telegram_connections(user_id, is_active);

-- 2. Enhance telegram_link_tokens for single-use + prior-token invalidation
ALTER TABLE public.telegram_link_tokens
  ADD COLUMN IF NOT EXISTS invalidated_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_telegram_link_tokens_user_created
  ON public.telegram_link_tokens(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_telegram_link_tokens_expires_unused
  ON public.telegram_link_tokens(expires_at)
  WHERE used_at IS NULL AND invalidated_at IS NULL;

-- 3. Deduplicate daily reports & Telegram webhook deliveries
CREATE INDEX IF NOT EXISTS idx_telegram_reports_user_type_sent
  ON public.telegram_reports(user_id, report_type, sent_at DESC);

CREATE TABLE IF NOT EXISTS public.telegram_webhook_updates (
  update_id BIGINT PRIMARY KEY,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.telegram_webhook_updates ENABLE ROW LEVEL SECURITY;

-- 4. Atomic single-use token verification & Telegram account binding RPC
CREATE OR REPLACE FUNCTION public.verify_and_connect_telegram(
  p_token_hash TEXT,
  p_chat_id TEXT,
  p_telegram_user_id TEXT DEFAULT NULL,
  p_username TEXT DEFAULT NULL,
  p_first_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_token RECORD;
  v_profile RECORD;
  v_conflict RECORD;
BEGIN
  IF p_token_hash IS NULL OR length(trim(p_token_hash)) = 0 OR p_chat_id IS NULL OR length(trim(p_chat_id)) = 0 THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;

  SELECT *
  INTO v_token
  FROM public.telegram_link_tokens
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;

  IF v_token.used_at IS NOT NULL OR v_token.invalidated_at IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'already_used');
  END IF;

  IF v_token.expires_at <= NOW() THEN
    RETURN jsonb_build_object('status', 'expired');
  END IF;

  SELECT id, account_status
  INTO v_profile
  FROM public.profiles
  WHERE id = v_token.user_id;

  IF NOT FOUND OR v_profile.account_status <> 'active' THEN
    RETURN jsonb_build_object('status', 'invalid_user');
  END IF;

  SELECT user_id
  INTO v_conflict
  FROM public.telegram_connections
  WHERE user_id <> v_token.user_id
    AND is_active = TRUE
    AND (
      telegram_chat_id = p_chat_id
      OR (p_telegram_user_id IS NOT NULL AND length(trim(p_telegram_user_id)) > 0 AND telegram_user_id = p_telegram_user_id)
    )
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object('status', 'already_linked_other');
  END IF;

  -- Consume token atomically and invalidate any older unused tokens for this user
  UPDATE public.telegram_link_tokens
  SET used_at = NOW()
  WHERE id = v_token.id;

  UPDATE public.telegram_link_tokens
  SET invalidated_at = NOW()
  WHERE user_id = v_token.user_id
    AND id <> v_token.id
    AND used_at IS NULL
    AND invalidated_at IS NULL;

  INSERT INTO public.telegram_connections (
    user_id,
    telegram_chat_id,
    telegram_user_id,
    telegram_username,
    telegram_first_name,
    connected,
    is_active,
    connected_at,
    verified_at,
    disconnected_at,
    last_error,
    updated_at
  )
  VALUES (
    v_token.user_id,
    p_chat_id,
    NULLIF(trim(COALESCE(p_telegram_user_id, '')), ''),
    NULLIF(trim(COALESCE(p_username, '')), ''),
    NULLIF(trim(COALESCE(p_first_name, '')), ''),
    TRUE,
    TRUE,
    NOW(),
    NOW(),
    NULL,
    NULL,
    NOW()
  )
  ON CONFLICT (user_id) DO UPDATE SET
    telegram_chat_id = EXCLUDED.telegram_chat_id,
    telegram_user_id = EXCLUDED.telegram_user_id,
    telegram_username = EXCLUDED.telegram_username,
    telegram_first_name = EXCLUDED.telegram_first_name,
    connected = TRUE,
    is_active = TRUE,
    connected_at = NOW(),
    verified_at = NOW(),
    disconnected_at = NULL,
    last_error = NULL,
    updated_at = NOW();

  RETURN jsonb_build_object('status', 'connected', 'user_id', v_token.user_id);
END;
$$;

REVOKE ALL ON FUNCTION public.verify_and_connect_telegram(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_and_connect_telegram(TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;

-- 5. Ensure user-scoped RLS policies on Telegram tables remain intact
ALTER TABLE public.telegram_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.telegram_link_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.telegram_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own telegram connection" ON public.telegram_connections;
CREATE POLICY "Users manage own telegram connection"
  ON public.telegram_connections
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users manage own telegram link tokens" ON public.telegram_link_tokens;
CREATE POLICY "Users manage own telegram link tokens"
  ON public.telegram_link_tokens
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users view own telegram reports" ON public.telegram_reports;
CREATE POLICY "Users view own telegram reports"
  ON public.telegram_reports
  FOR SELECT
  USING (auth.uid() = user_id);
