import crypto from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptSecret, hashToken, timingSafeEqualStr } from "@/lib/crypto";
import { getServerEnv } from "@/lib/env";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export const TELEGRAM_TOKEN_TTL_MS = 10 * 60 * 1000;
const TOKEN_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 chars, no O/0/I/1 ambiguity
const PROCESSED_UPDATE_CACHE = new Map<number, number>();
const MAX_UPDATE_CACHE_SIZE = 2000;

export interface TelegramRuntimeConfig {
  botToken: string;
  botUsername: string;
  webhookSecret: string;
  enabled: boolean;
  webhookConfigured: boolean;
  webhookUrl: string | null;
  lastWebhookActivity: string | null;
}

export interface TelegramApiResponse<T = unknown> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
  parameters?: { retry_after?: number };
}

export interface TelegramUpdate {
  update_id?: number;
  message?: {
    message_id?: number;
    text?: string;
    chat?: { id?: number | string; type?: string };
    from?: { id?: number | string; username?: string; first_name?: string };
  };
}

export type TokenVerificationStatus =
  | "connected"
  | "invalid"
  | "expired"
  | "already_used"
  | "already_linked_other"
  | "invalid_user"
  | "error";

export interface TokenVerificationResult {
  status: TokenVerificationStatus;
  userId?: string;
  error?: string;
}

export function normalizeBotUsername(raw?: string | null): string {
  return (raw || "").trim().replace(/^@+/, "");
}

/**
 * Generates an unpredictable cryptographically random connection token with `BW-` prefix.
 * Uses 16 unbiased symbols from a 32-char alphabet (80 bits of entropy) compatible with
 * Telegram deep-link `?start=<payload>` constraints.
 */
export function generateTelegramLinkToken(): string {
  const bytes = crypto.randomBytes(16);
  let suffix = "";
  for (let i = 0; i < 16; i++) {
    suffix += TOKEN_ALPHABET[bytes[i] % TOKEN_ALPHABET.length];
  }
  return `BW-${suffix}`;
}

export function buildTelegramDeepLink(botUsername: string, rawToken: string): string {
  const cleanUser = normalizeBotUsername(botUsername);
  return `https://t.me/${encodeURIComponent(cleanUser)}?start=${encodeURIComponent(rawToken)}`;
}

export function verifyTelegramWebhookSecret(
  headerSecret: string | null,
  configuredSecret: string
): { ok: true } | { ok: false; status: number; reason: string } {
  const expected = configuredSecret.trim();
  if (!expected) {
    return { ok: false, status: 401, reason: "Telegram webhook secret is not configured." };
  }
  const received = (headerSecret || "").trim();
  if (!received || !timingSafeEqualStr(received, expected)) {
    return { ok: false, status: 401, reason: "Invalid Telegram webhook secret." };
  }
  return { ok: true };
}

export async function getTelegramConfig(
  adminOverride?: SupabaseClient
): Promise<TelegramRuntimeConfig> {
  const env = getServerEnv();
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/$/, "");
  const admin = adminOverride ?? getSupabaseAdminClient();
  let dbCfg: Record<string, unknown> = {};
  let dbSecrets: Record<string, unknown> = {};

  if (admin) {
    const { data } = await admin
      .from("admin_settings")
      .select("setting_key, setting_value")
      .in("setting_key", ["telegram_config", "telegram_secrets"]);

    for (const row of data || []) {
      if (row.setting_key === "telegram_config" && row.setting_value && typeof row.setting_value === "object") {
        dbCfg = row.setting_value as Record<string, unknown>;
      }
      if (row.setting_key === "telegram_secrets" && row.setting_value && typeof row.setting_value === "object") {
        dbSecrets = row.setting_value as Record<string, unknown>;
      }
    }
  }

  let botToken = env.TELEGRAM_BOT_TOKEN || "";
  const encBotToken =
    (typeof dbSecrets.bot_token === "string" && dbSecrets.bot_token) ||
    (typeof dbCfg.bot_token_enc === "string" && dbCfg.bot_token_enc) ||
    "";
  if (encBotToken) {
    try {
      const dec = decryptSecret(encBotToken);
      if (dec) botToken = dec;
    } catch {
      // Fall back to env if encrypted value cannot be decrypted
    }
  }

  let webhookSecret = env.TELEGRAM_WEBHOOK_SECRET || "";
  const encWebhookSecret =
    (typeof dbSecrets.webhook_secret === "string" && dbSecrets.webhook_secret) ||
    (typeof dbCfg.webhook_secret_enc === "string" && dbCfg.webhook_secret_enc) ||
    "";
  if (encWebhookSecret) {
    try {
      const dec = decryptSecret(encWebhookSecret);
      if (dec) webhookSecret = dec;
    } catch {
      // Fall back to env
    }
  }

  const botUsername = normalizeBotUsername(
    (typeof dbCfg.bot_username === "string" && dbCfg.bot_username) ||
      env.TELEGRAM_BOT_USERNAME ||
      ""
  );

  return {
    botToken,
    botUsername,
    webhookSecret,
    enabled: dbCfg.enabled !== false && Boolean(botToken),
    webhookConfigured: Boolean(dbCfg.webhook_configured),
    webhookUrl:
      typeof dbCfg.webhook_url === "string" && dbCfg.webhook_url
        ? dbCfg.webhook_url
        : `${appUrl}/api/telegram/webhook`,
    lastWebhookActivity:
      typeof dbCfg.last_webhook_activity === "string" ? dbCfg.last_webhook_activity : null,
  };
}

export async function callTelegramApi<T = unknown>(
  botToken: string,
  method: string,
  body?: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch
): Promise<TelegramApiResponse<T>> {
  if (!botToken) {
    return { ok: false, description: "Telegram bot token is not configured" };
  }
  const url = `https://api.telegram.org/bot${botToken}/${method}`;
  try {
    const res = await fetchImpl(url, {
      method: body ? "POST" : "GET",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });
    const json = (await res.json().catch(() => ({}))) as TelegramApiResponse<T>;
    if (!res.ok && json.ok !== false) {
      return {
        ok: false,
        error_code: res.status,
        description: json.description || `Telegram HTTP ${res.status}`,
      };
    }
    return json;
  } catch (err) {
    return {
      ok: false,
      description: err instanceof Error ? err.message : "Telegram API network error",
    };
  }
}

export async function sendTelegramMessageWithRetry(
  botToken: string,
  chatId: string | number,
  text: string,
  parseMode: "HTML" | "Markdown" = "HTML",
  options?: {
    maxRetries?: number;
    baseDelayMs?: number;
    fetchImpl?: typeof fetch;
  }
): Promise<TelegramApiResponse<{ message_id: number }>> {
  const maxRetries = options?.maxRetries ?? 2;
  const baseDelayMs = options?.baseDelayMs ?? (process.env.NODE_ENV === "test" ? 5 : 350);
  const fetchImpl = options?.fetchImpl ?? fetch;

  let lastResponse: TelegramApiResponse<{ message_id: number }> = {
    ok: false,
    description: "Unknown Telegram delivery error",
  };

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    lastResponse = await callTelegramApi<{ message_id: number }>(
      botToken,
      "sendMessage",
      {
        chat_id: chatId,
        text,
        parse_mode: parseMode,
        disable_web_page_preview: true,
      },
      fetchImpl
    );

    if (lastResponse.ok) {
      return lastResponse;
    }

    const code = lastResponse.error_code ?? 0;
    const isTransient =
      code === 429 ||
      code >= 500 ||
      code === 0 ||
      (lastResponse.description || "").toLowerCase().includes("network");

    if (!isTransient || attempt === maxRetries) {
      break;
    }

    const retryAfterSec = lastResponse.parameters?.retry_after;
    const delayMs =
      typeof retryAfterSec === "number" && retryAfterSec > 0
        ? Math.min(retryAfterSec * 1000, process.env.NODE_ENV === "test" ? 20 : 5000)
        : baseDelayMs * Math.pow(2, attempt);

    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }

  return lastResponse;
}

export async function sendTelegramMessage(
  botToken: string,
  chatId: string | number,
  text: string,
  parseMode: "HTML" | "Markdown" = "HTML"
): Promise<TelegramApiResponse<{ message_id: number }>> {
  return sendTelegramMessageWithRetry(botToken, chatId, text, parseMode);
}

export async function getTelegramWebhookInfo(botToken: string): Promise<
  TelegramApiResponse<{
    url?: string;
    has_custom_certificate?: boolean;
    pending_update_count?: number;
    last_error_date?: number;
    last_error_message?: string;
  }>
> {
  return callTelegramApi(botToken, "getWebhookInfo");
}

function isRpcMissingError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const msg = (err.message || "").toLowerCase();
  return (
    err.code === "PGRST202" ||
    err.code === "42883" ||
    msg.includes("verify_and_connect_telegram") ||
    msg.includes("could not find the function")
  );
}

/**
 * Verifies a raw connection token atomically and links the Telegram user/chat to the
 * token owner's BENZWELL account. Uses SQL RPC `verify_and_connect_telegram` when available
 * and falls back safely to conditional atomic queries if migration 005 is pending.
 */
export async function verifyAndConnectTelegramToken(params: {
  admin: SupabaseClient;
  rawToken: string;
  chatId: string;
  telegramUserId: string | null;
  username: string | null;
  firstName: string | null;
}): Promise<TokenVerificationResult> {
  const trimmed = params.rawToken.trim();
  if (!trimmed || trimmed.length < 8) {
    return { status: "invalid" };
  }

  const tokenHash = hashToken(trimmed);
  const nowIso = new Date().toISOString();

  // Attempt atomic PostgreSQL RPC first
  const rpcRes = await params.admin.rpc("verify_and_connect_telegram", {
    p_token_hash: tokenHash,
    p_chat_id: params.chatId,
    p_telegram_user_id: params.telegramUserId,
    p_username: params.username,
    p_first_name: params.firstName,
  });

  if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === "object") {
    const payload = rpcRes.data as { status?: TokenVerificationStatus; user_id?: string };
    if (payload.status) {
      return {
        status: payload.status,
        userId: payload.user_id,
      };
    }
  } else if (rpcRes.error && !isRpcMissingError(rpcRes.error)) {
    return { status: "error", error: rpcRes.error.message };
  }

  // Fallback atomic sequential path (for test harnesses or un-migrated databases)
  const { data: tokenRow, error: tokenErr } = await params.admin
    .from("telegram_link_tokens")
    .select("*")
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (tokenErr) {
    return { status: "error", error: tokenErr.message };
  }
  if (!tokenRow) {
    return { status: "invalid" };
  }
  if (tokenRow.used_at || tokenRow.invalidated_at) {
    return { status: "already_used" };
  }
  if (new Date(tokenRow.expires_at).getTime() <= Date.now()) {
    return { status: "expired" };
  }

  const { data: profile } = await params.admin
    .from("profiles")
    .select("id, account_status")
    .eq("id", tokenRow.user_id)
    .maybeSingle();

  if (!profile || profile.account_status !== "active") {
    return { status: "invalid_user" };
  }

  // Ensure this Telegram chat/user isn't actively linked to a different BENZWELL user
  const { data: conflictRows } = await params.admin
    .from("telegram_connections")
    .select("user_id, telegram_chat_id, telegram_user_id, connected, is_active")
    .neq("user_id", tokenRow.user_id);

  const hasConflict = (conflictRows || []).some((row) => {
    const active = row.is_active ?? row.connected;
    if (!active) return false;
    if (row.telegram_chat_id === params.chatId) return true;
    if (params.telegramUserId && row.telegram_user_id === params.telegramUserId) return true;
    return false;
  });

  if (hasConflict) {
    return { status: "already_linked_other" };
  }

  // Claim token conditionally so concurrent requests cannot reuse it
  const { data: claimed, error: claimErr } = await params.admin
    .from("telegram_link_tokens")
    .update({ used_at: nowIso })
    .eq("id", tokenRow.id)
    .is("used_at", null)
    .select("id")
    .maybeSingle();

  if (claimErr) {
    return { status: "error", error: claimErr.message };
  }
  if (!claimed) {
    return { status: "already_used" };
  }

  // Upsert connection cleanly
  const upsertPayload = {
    user_id: tokenRow.user_id,
    telegram_chat_id: params.chatId,
    telegram_user_id: params.telegramUserId,
    telegram_username: params.username,
    telegram_first_name: params.firstName,
    connected: true,
    is_active: true,
    connected_at: nowIso,
    verified_at: nowIso,
    disconnected_at: null,
    last_error: null,
  };

  let { error: upsertErr } = await params.admin
    .from("telegram_connections")
    .upsert(upsertPayload, { onConflict: "user_id" });

  // Graceful fallback if migration 005 columns aren't created yet
  if (upsertErr && upsertErr.message.includes("column")) {
    const legacyPayload = {
      user_id: tokenRow.user_id,
      telegram_chat_id: params.chatId,
      telegram_username: params.username,
      telegram_first_name: params.firstName,
      connected: true,
      connected_at: nowIso,
      disconnected_at: null,
    };
    const retry = await params.admin
      .from("telegram_connections")
      .upsert(legacyPayload, { onConflict: "user_id" });
    upsertErr = retry.error;
  }

  if (upsertErr) {
    return { status: "error", error: upsertErr.message };
  }

  return { status: "connected", userId: tokenRow.user_id };
}

export async function invalidatePreviousTelegramTokens(
  admin: SupabaseClient,
  userId: string
): Promise<void> {
  const nowIso = new Date().toISOString();
  const { error } = await admin
    .from("telegram_link_tokens")
    .update({ invalidated_at: nowIso, expires_at: nowIso })
    .eq("user_id", userId)
    .is("used_at", null)
    .is("invalidated_at", null);

  if (error && error.message.includes("invalidated_at")) {
    await admin
      .from("telegram_link_tokens")
      .update({ expires_at: nowIso })
      .eq("user_id", userId)
      .is("used_at", null);
  }
}

export interface DailyReportContext {
  discoveredCount?: number;
  relevantCount?: number;
  applicationsSubmitted?: number;
  applicationsFailed?: number;
  executionStatus?: string;
  searchDate?: string;
  sourceErrors?: Record<string, string>;
  failedCompletely?: boolean;
  failureReason?: string;
}

export async function buildDailyReportForUser(
  userId: string,
  adminOverride?: SupabaseClient,
  context?: DailyReportContext
): Promise<string> {
  const admin = adminOverride ?? getSupabaseAdminClient();
  if (!admin) return "BENZWELL AI Daily Report unavailable (database unconfigured).";

  const todayStart = new Date();
  todayStart.setUTCHours(0, 0, 0, 0);
  const startIso = todayStart.toISOString();
  const displayDate =
    context?.searchDate ||
    new Date().toLocaleDateString("en-IN", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "short",
      day: "numeric",
    });

  const [
    { data: profile },
    { data: prefs },
    { data: matches },
    { data: apps },
  ] = await Promise.all([
    admin.from("profiles").select("full_name, automation_suspended, account_status").eq("id", userId).single(),
    admin.from("job_preferences").select("agent_active").eq("user_id", userId).single(),
    admin
      .from("job_matches")
      .select("match_score, eligible, is_dream_company, created_at, job:jobs(title, company, location, application_url)")
      .eq("user_id", userId)
      .gte("created_at", startIso)
      .order("match_score", { ascending: false })
      .limit(50),
    admin
      .from("applications")
      .select("application_status, updated_at, job:jobs(title, company, application_url)")
      .eq("user_id", userId)
      .gte("updated_at", startIso),
  ]);

  const userName = escapeHtml(profile?.full_name || "BENZWELL User");

  if (context?.failedCompletely) {
    return [
      `<b>BENZWELL AI JOB HUNTER</b>`,
      `<b>Daily Job Search Report</b>`,
      ``,
      `• <b>Search Date:</b> ${escapeHtml(displayDate)}`,
      `• <b>User:</b> ${userName}`,
      `• <b>Execution Status:</b> Failed`,
      ``,
      `⚠️ <b>Daily Job Discovery Failed</b>`,
      `Reason: ${escapeHtml(context.failureReason || "Temporary job source or system error.")}`,
      ``,
      `Our scheduler has logged this failure and queued an automatic retry. Your existing saved matches remain safe in your dashboard.`,
    ].join("\n");
  }

  const allMatches = matches || [];
  const relevantMatches = allMatches.filter(
    (m) => (m as { eligible?: boolean }).eligible !== false && m.match_score >= 50
  );
  const excellentMatches = relevantMatches.filter((m) => m.match_score >= 80);
  const goodMatches = relevantMatches.filter((m) => m.match_score >= 65 && m.match_score < 80);
  const dreamHits = relevantMatches.filter((m) => m.is_dream_company);
  const otherCompanyHits = relevantMatches.filter((m) => !m.is_dream_company);

  const applied = (apps || []).filter((a) => a.application_status === "Applied");
  const pending = (apps || []).filter((a) =>
    ["Prepared", "Preparing", "Awaiting Approval", "Ready to Apply"].includes(
      a.application_status
    )
  );
  const failed = (apps || []).filter((a) =>
    ["Application Failed", "Manual Action Required"].includes(a.application_status)
  );

  const discoveredTotal = context?.discoveredCount ?? allMatches.length;
  const relevantTotal = context?.relevantCount ?? relevantMatches.length;
  const submittedTotal = context?.applicationsSubmitted ?? applied.length;
  const failedAppsTotal = context?.applicationsFailed ?? failed.length;
  const execStatus =
    context?.executionStatus ||
    (profile?.automation_suspended || profile?.account_status === "suspended"
      ? "Suspended"
      : prefs?.agent_active
        ? "Completed"
        : "Completed");

  const lines: string[] = [
    `<b>BENZWELL AI JOB HUNTER</b>`,
    `<b>Daily Job Search Report</b>`,
    ``,
    `• <b>Search Date:</b> ${escapeHtml(displayDate)}`,
    `• <b>User Name:</b> ${userName}`,
    `• <b>Execution Status:</b> ${escapeHtml(execStatus)}`,
    `• <b>Jobs Discovered:</b> ${discoveredTotal}`,
    `• <b>Relevant Jobs (50%+):</b> ${relevantTotal}`,
    `• <b>Excellent / Good Matches:</b> ${excellentMatches.length} / ${goodMatches.length}`,
    `• <b>Dream Company / Other Matches:</b> ${dreamHits.length} / ${otherCompanyHits.length}`,
    `• <b>Applications Successfully Submitted:</b> ${submittedTotal}`,
    `• <b>Applications Pending Review:</b> ${pending.length}`,
    `• <b>Failed Applications / Manual Required:</b> ${failedAppsTotal}`,
  ];

  if (relevantMatches.length > 0) {
    lines.push("", "<b>Top Matching Opportunities Today:</b>");
    for (const m of relevantMatches.slice(0, 5)) {
      const job =
        (m.job as unknown as {
          title?: string;
          company?: string;
          location?: string;
          application_url?: string;
        } | null) || {};
      const star = m.is_dream_company ? " ⭐ Dream" : "";
      const locText = job.location ? ` (${escapeHtml(job.location)})` : "";
      lines.push(
        `  🎯 <b>${escapeHtml(job.title || "Role")}</b> — ${escapeHtml(job.company || "Company")}${star} • <b>${m.match_score}/100</b>${locText}`
      );
      if (job.application_url) {
        lines.push(`     Apply: ${escapeHtml(job.application_url)}`);
      }
    }
  }

  if (applied.length > 0) {
    lines.push("", "<b>Applications Submitted Today:</b>");
    for (const a of applied.slice(0, 5)) {
      const job = (a.job as unknown as { title?: string; company?: string } | null) || {};
      lines.push(`  ✅ ${escapeHtml(job.title || "Role")} — ${escapeHtml(job.company || "Company")}`);
    }
  }

  // Important truthful recommendations
  const recommendations: string[] = [];
  if (relevantMatches.length === 0) {
    recommendations.push(
      "No new 50%+ matching openings appeared today; consider broadening preferred locations or reviewing target skills."
    );
  } else if (excellentMatches.length > 0) {
    recommendations.push(
      `Review ${excellentMatches.length} Excellent Match role(s) in your dashboard to prepare/submit tailored applications.`
    );
  }
  if (failed.length > 0) {
    recommendations.push(
      `${failed.length} application(s) require manual review or attention in My Applications.`
    );
  }
  const sourceErrEntries = Object.entries(context?.sourceErrors || {});
  if (sourceErrEntries.length > 0) {
    recommendations.push(
      `Partial source issue: ${sourceErrEntries
        .map(([src, err]) => `${src} (${err})`)
        .slice(0, 3)
        .join("; ")}. Other sources continued normally.`
    );
  }

  if (recommendations.length > 0) {
    lines.push("", "<b>Important Recommendations:</b>");
    for (const r of recommendations) {
      lines.push(`  • ${escapeHtml(r)}`);
    }
  }

  lines.push("", `<i>Reply /jobs, /applications, or /status anytime for live database updates.</i>`);
  return lines.join("\n");
}

async function persistTelegramReportRecord(
  admin: SupabaseClient,
  record: {
    user_id: string;
    report_type: string;
    report_content: string;
    delivery_status: "pending" | "sent" | "failed" | "unavailable";
    telegram_message_id: string | null;
    error_message: string | null;
    sent_at: string | null;
    report_date: string;
  }
): Promise<void> {
  const { error } = await admin.from("telegram_reports").insert(record);
  if (error) {
    // Graceful fallback if migration 006 hasn't added telegram_message_id or 'unavailable'
    const fallbackStatus =
      record.delivery_status === "unavailable" ? "pending" : record.delivery_status;
    await admin.from("telegram_reports").insert({
      user_id: record.user_id,
      report_date: record.report_date,
      report_type: record.report_type,
      report_content: record.report_content,
      delivery_status: fallbackStatus,
      error_message: record.error_message,
      sent_at: record.sent_at,
    });
  }
}

export async function sendDailyReportToUser(
  userId: string,
  reportType: "daily" | "test" | "instant" | "error" = "daily",
  options?: {
    admin?: SupabaseClient;
    botTokenOverride?: string;
    fetchImpl?: typeof fetch;
    force?: boolean;
    context?: DailyReportContext;
  }
): Promise<{
  ok: boolean;
  error?: string;
  reportContent?: string;
  skippedDuplicate?: boolean;
  deliveryUnavailable?: boolean;
}> {
  const admin = options?.admin ?? getSupabaseAdminClient();
  if (!admin) return { ok: false, error: "Supabase admin client unavailable" };

  const todayKey = new Date().toISOString().slice(0, 10);
  const todayStart = new Date();
  todayStart.setUTCHours(0, 0, 0, 0);

  // Prevent duplicate daily reports for the same UTC day (even on task retries)
  if (reportType === "daily" && !options?.force) {
    const { data: existingToday } = await admin
      .from("telegram_reports")
      .select("id, report_content")
      .eq("user_id", userId)
      .eq("report_type", "daily")
      .eq("delivery_status", "sent")
      .gte("sent_at", todayStart.toISOString())
      .limit(1);

    if (existingToday && existingToday.length > 0) {
      return {
        ok: true,
        skippedDuplicate: true,
        reportContent: existingToday[0].report_content,
      };
    }
  }

  const [{ data: profile }, { data: conn }, cfg] = await Promise.all([
    admin.from("profiles").select("account_status").eq("id", userId).maybeSingle(),
    admin
      .from("telegram_connections")
      .select("telegram_chat_id, connected, is_active")
      .eq("user_id", userId)
      .maybeSingle(),
    getTelegramConfig(admin),
  ]);

  if (profile && profile.account_status !== "active") {
    return { ok: false, error: "User account is not active." };
  }

  const content = await buildDailyReportForUser(userId, admin, options?.context);
  const botToken = options?.botTokenOverride || cfg.botToken;
  const isConnectionActive = Boolean(
    conn && conn.connected && conn.is_active !== false && conn.telegram_chat_id
  );

  // Always save report in dashboard even if Telegram is unavailable/disconnected
  if (!botToken || (!options?.botTokenOverride && !cfg.enabled)) {
    const errMsg = "Telegram bot is not configured or disabled.";
    if (reportType === "daily") {
      await persistTelegramReportRecord(admin, {
        user_id: userId,
        report_date: todayKey,
        report_type: reportType,
        report_content: content,
        delivery_status: "unavailable",
        telegram_message_id: null,
        error_message: errMsg,
        sent_at: null,
      });
    }
    return { ok: false, error: errMsg, reportContent: content, deliveryUnavailable: true };
  }

  if (!isConnectionActive || !conn?.telegram_chat_id) {
    const errMsg = "User has no active verified Telegram connection.";
    if (reportType === "daily") {
      await persistTelegramReportRecord(admin, {
        user_id: userId,
        report_date: todayKey,
        report_type: reportType,
        report_content: content,
        delivery_status: "unavailable",
        telegram_message_id: null,
        error_message: errMsg,
        sent_at: null,
      });
    }
    return { ok: false, error: errMsg, reportContent: content, deliveryUnavailable: true };
  }

  const sent = await sendTelegramMessageWithRetry(botToken, conn.telegram_chat_id, content, "HTML", {
    fetchImpl: options?.fetchImpl,
  });

  const nowIso = new Date().toISOString();
  await persistTelegramReportRecord(admin, {
    user_id: userId,
    report_date: todayKey,
    report_type: reportType,
    report_content: content,
    delivery_status: sent.ok ? "sent" : "failed",
    telegram_message_id: sent.result?.message_id ? String(sent.result.message_id) : null,
    error_message: sent.ok ? null : sent.description || "Delivery failed",
    sent_at: sent.ok ? nowIso : null,
  });

  if (!sent.ok) {
    const blocked =
      sent.error_code === 403 ||
      (sent.description || "").toLowerCase().includes("blocked");
    await admin
      .from("telegram_connections")
      .update({
        last_error: sent.description || "Delivery failed",
        ...(blocked ? { is_active: false, connected: false } : {}),
      })
      .eq("user_id", userId);
  } else {
    await admin
      .from("telegram_connections")
      .update({ last_error: null })
      .eq("user_id", userId);
  }

  return {
    ok: sent.ok,
    error: sent.ok ? undefined : sent.description,
    reportContent: content,
  };
}

export async function recordTelegramWebhookActivity(admin: SupabaseClient): Promise<void> {
  const { data: existingSetting } = await admin
    .from("admin_settings")
    .select("setting_value")
    .eq("setting_key", "telegram_config")
    .maybeSingle();

  const currentVal = (existingSetting?.setting_value as Record<string, unknown> | undefined) || {};
  await admin.from("admin_settings").upsert(
    {
      setting_key: "telegram_config",
      setting_value: {
        ...currentVal,
        last_webhook_activity: new Date().toISOString(),
      },
      is_secret: true,
    },
    { onConflict: "setting_key" }
  );
}

export async function isDuplicateWebhookUpdate(
  admin: SupabaseClient,
  updateId?: number
): Promise<boolean> {
  if (typeof updateId !== "number" || !Number.isFinite(updateId)) {
    return false;
  }

  const now = Date.now();
  if (PROCESSED_UPDATE_CACHE.has(updateId)) {
    return true;
  }

  // Prune cache if oversized
  if (PROCESSED_UPDATE_CACHE.size >= MAX_UPDATE_CACHE_SIZE) {
    const oldestKey = PROCESSED_UPDATE_CACHE.keys().next().value;
    if (oldestKey !== undefined) PROCESSED_UPDATE_CACHE.delete(oldestKey);
  }
  PROCESSED_UPDATE_CACHE.set(updateId, now);

  try {
    const { error } = await admin
      .from("telegram_webhook_updates")
      .insert({ update_id: updateId });
    if (error && (error.code === "23505" || error.message.toLowerCase().includes("duplicate"))) {
      return true;
    }
  } catch {
    // Table may not exist before migration 005; in-memory check still protects current instance
  }

  return false;
}

export const TELEGRAM_CONNECTED_CONFIRMATION_MESSAGE = [
  "✅ Your Telegram account is now connected to BENZWELL AI!",
  "",
  "Your AI Job Agent will now send you daily job search and application reports here.",
  "",
  "Available commands:",
  "/status — Check your AI Job Agent status",
  "/report — Receive today's job summary",
  "/jobs — View top matched jobs",
  "/applications — Check recent applications",
  "/pause — Pause daily job automation",
  "/resume — Resume daily job automation",
  "/help — View available commands",
].join("\n");

export async function processTelegramWebhookUpdate(params: {
  admin: SupabaseClient;
  botToken: string;
  update: TelegramUpdate;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; action: string }> {
  const { admin, botToken, update, fetchImpl } = params;
  const message = update.message;
  const chatId = message?.chat?.id !== undefined ? String(message.chat.id) : "";
  const text = (message?.text || "").trim();

  if (!message || !chatId) {
    return { ok: true, action: "ignored_non_message" };
  }

  if (await isDuplicateWebhookUpdate(admin, update.update_id)) {
    return { ok: true, action: "duplicate_update_ignored" };
  }

  const telegramUserId = message.from?.id !== undefined ? String(message.from.id) : null;
  const username = message.from?.username || null;
  const firstName = message.from?.first_name || null;

  const sendReply = (replyText: string, parseMode: "HTML" | "Markdown" = "HTML") =>
    sendTelegramMessageWithRetry(botToken, chatId, replyText, parseMode, { fetchImpl });

  // Handle /start <TOKEN> and bare /start
  if (text.startsWith("/start")) {
    const parts = text.split(/\s+/);
    const rawToken = (parts[1] || "").trim();

    if (!rawToken) {
      const { data: existingConn } = await admin
        .from("telegram_connections")
        .select("user_id, connected, is_active")
        .eq("telegram_chat_id", chatId)
        .maybeSingle();

      if (existingConn && existingConn.connected && existingConn.is_active !== false) {
        await sendReply(TELEGRAM_CONNECTED_CONFIRMATION_MESSAGE, "HTML");
        return { ok: true, action: "start_already_connected" };
      }

      await sendReply(
        [
          "👋 Welcome to <b>BENZWELL AI</b>!",
          "",
          "To connect your account, open your BENZWELL AI Dashboard → Telegram Reports, click <b>Connect Telegram</b>, and open your unique verification link (or scan the QR code).",
        ].join("\n")
      );
      return { ok: true, action: "start_without_token" };
    }

    const verification = await verifyAndConnectTelegramToken({
      admin,
      rawToken,
      chatId,
      telegramUserId,
      username,
      firstName,
    });

    switch (verification.status) {
      case "connected":
        await sendReply(TELEGRAM_CONNECTED_CONFIRMATION_MESSAGE, "HTML");
        return { ok: true, action: "verified_and_connected" };
      case "expired":
        await sendReply(
          "⏰ <b>Token Expired</b>\n\nThis verification token has expired (tokens are valid for 10 minutes). Please click <b>Generate New Token</b> in your BENZWELL AI dashboard."
        );
        return { ok: true, action: "token_expired" };
      case "already_used":
        await sendReply(
          "❌ <b>Token Already Used</b>\n\nEach verification token is single-use. Please click <b>Generate New Token</b> in your BENZWELL AI dashboard to connect."
        );
        return { ok: true, action: "token_already_used" };
      case "already_linked_other":
        await sendReply(
          "⚠️ <b>Telegram Already Linked</b>\n\nThis Telegram account is already connected to another BENZWELL AI account. Please disconnect it from that account first before linking here."
        );
        return { ok: true, action: "telegram_already_linked_other" };
      case "invalid_user":
        await sendReply(
          "⚠️ <b>Account Inactive</b>\n\nThe BENZWELL AI account for this token is not active or could not be found."
        );
        return { ok: true, action: "invalid_user" };
      default:
        await sendReply(
          "❌ <b>Invalid Connection Token</b>\n\nWe could not verify this token. Please open your BENZWELL AI dashboard and generate a new Telegram connection link."
        );
        return { ok: true, action: "token_invalid" };
    }
  }

  // Commands below require an active verified connection bound to this Telegram chatId
  const { data: conn } = await admin
    .from("telegram_connections")
    .select("user_id, connected, is_active")
    .eq("telegram_chat_id", chatId)
    .maybeSingle();

  const isActiveConn = Boolean(conn && conn.connected && conn.is_active !== false);
  const command = text.split(/\s+/)[0].toLowerCase().split("@")[0];

  if (command === "/help") {
    await sendReply(
      [
        "<b>BENZWELL AI Commands</b>",
        "/status — Check your AI Job Agent status",
        "/report — Receive today's job summary",
        "/jobs — View top matched jobs",
        "/applications — Check recent applications",
        "/pause — Pause daily job automation",
        "/resume — Resume daily job automation",
        "/help — Show this help menu",
      ].join("\n")
    );
    return { ok: true, action: "help" };
  }

  if (!isActiveConn || !conn?.user_id) {
    await sendReply(
      "⚠️ Your Telegram is not actively connected to a BENZWELL AI account.\n\nOpen your BENZWELL AI Dashboard → Telegram Reports and click <b>Connect Telegram</b> to verify."
    );
    return { ok: true, action: "unlinked_command" };
  }

  const userId = conn.user_id;

  if (command === "/status") {
    const [{ data: profile }, { data: prefs }] = await Promise.all([
      admin
        .from("profiles")
        .select("full_name, automation_suspended, account_status")
        .eq("id", userId)
        .single(),
      admin
        .from("job_preferences")
        .select("agent_active, daily_application_limit")
        .eq("user_id", userId)
        .single(),
    ]);
    const suspended =
      Boolean(profile?.automation_suspended) || profile?.account_status === "suspended";
    const statusText = suspended
      ? "Suspended by Superadmin"
      : prefs?.agent_active
        ? "Active"
        : "Paused";

    await sendReply(
      [
        `<b>BENZWELL AI Agent Status</b>`,
        `Account: ${escapeHtml(profile?.full_name || "Connected User")}`,
        `Agent State: <b>${statusText}</b>`,
        `Daily App Limit: ${prefs?.daily_application_limit ?? 10}`,
      ].join("\n")
    );
    return { ok: true, action: "status" };
  }

  if (command === "/report") {
    const rep = await buildDailyReportForUser(userId, admin);
    await sendReply(rep);
    return { ok: true, action: "report" };
  }

  if (command === "/jobs") {
    const { data: matches } = await admin
      .from("job_matches")
      .select("match_score, is_dream_company, job:jobs(title, company, location)")
      .eq("user_id", userId)
      .order("match_score", { ascending: false })
      .limit(5);

    if (!matches || matches.length === 0) {
      await sendReply("No matched jobs yet. Run discovery from your BENZWELL AI Dashboard.");
    } else {
      const lines = ["<b>Top Matched Jobs</b>"];
      for (const m of matches) {
        const j = (m.job as unknown as { title?: string; company?: string; location?: string } | null) || {};
        lines.push(
          `🎯 <b>${escapeHtml(j.title || "Role")}</b> — ${escapeHtml(j.company || "Company")} (${m.match_score}%)${m.is_dream_company ? " ⭐" : ""}`
        );
      }
      await sendReply(lines.join("\n"));
    }
    return { ok: true, action: "jobs" };
  }

  if (command === "/applications") {
    const { data: apps } = await admin
      .from("applications")
      .select("application_status, job:jobs(title, company)")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .limit(5);

    if (!apps || apps.length === 0) {
      await sendReply("You have no applications recorded yet.");
    } else {
      const lines = ["<b>Recent Applications</b>"];
      for (const a of apps) {
        const j = (a.job as unknown as { title?: string; company?: string } | null) || {};
        lines.push(
          `• ${escapeHtml(j.title || "Role")} (${escapeHtml(j.company || "Company")}): <b>${escapeHtml(a.application_status)}</b>`
        );
      }
      await sendReply(lines.join("\n"));
    }
    return { ok: true, action: "applications" };
  }

  if (command === "/pause") {
    await admin
      .from("job_preferences")
      .update({ agent_active: false })
      .eq("user_id", userId);
    await sendReply("⏸️ Your AI Job Agent has been <b>paused</b>. Reply /resume anytime to reactivate.");
    return { ok: true, action: "pause" };
  }

  if (command === "/resume") {
    const { data: profile } = await admin
      .from("profiles")
      .select("automation_suspended, account_status")
      .eq("id", userId)
      .maybeSingle();

    if (profile?.automation_suspended || profile?.account_status === "suspended") {
      await sendReply(
        "⚠️ Automation for your account is currently paused by an administrator and cannot be resumed from Telegram."
      );
      return { ok: true, action: "resume_blocked_suspended" };
    }

    await admin
      .from("job_preferences")
      .update({ agent_active: true })
      .eq("user_id", userId);
    await sendReply("▶️ Your AI Job Agent is now <b>active</b> again.");
    return { ok: true, action: "resume" };
  }

  await sendReply(
    "Reply /help to view available BENZWELL AI commands (/status, /report, /jobs, /applications, /pause, /resume)."
  );
  return { ok: true, action: "unknown_command" };
}

function escapeHtml(str: string): string {
  return str
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export type InterviewTelegramNotificationType =
  | "kit_ready"
  | "session_completed"
  | "performance_report"
  | "interview_reminder"
  | "weakness_detected"
  | "recommended_practice";

export async function sendInterviewCoachNotification(params: {
  admin?: SupabaseClient;
  userId: string;
  type: InterviewTelegramNotificationType;
  payload: {
    companyName?: string;
    jobTitle?: string;
    questionCount?: number;
    difficulty?: string;
    sessionTitle?: string;
    overallScore?: number;
    weakSkills?: string[];
    scheduledDate?: string;
    scheduledTime?: string;
    timezone?: string;
    offsetMinutes?: number;
    locationOrLink?: string | null;
    reportText?: string;
  };
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; error?: string; skippedReason?: string }> {
  const admin = params.admin ?? getSupabaseAdminClient();
  if (!admin) return { ok: false, error: "Supabase admin client unavailable" };

  const [
    { data: adminCfgRow },
    { data: userSettings },
    { data: conn },
    cfg,
  ] = await Promise.all([
    admin
      .from("admin_settings")
      .select("setting_value")
      .eq("setting_key", "interview_coach_config")
      .maybeSingle(),
    admin
      .from("interview_settings")
      .select("telegram_notifications_enabled")
      .eq("user_id", params.userId)
      .maybeSingle(),
    admin
      .from("telegram_connections")
      .select("telegram_chat_id, connected, is_active")
      .eq("user_id", params.userId)
      .maybeSingle(),
    getTelegramConfig(admin),
  ]);

  const adminCoachCfg = (adminCfgRow?.setting_value as Record<string, unknown> | undefined) || {};
  if (
    adminCoachCfg.enabled === false ||
    adminCoachCfg.telegram_notifications_enabled === false
  ) {
    return {
      ok: false,
      skippedReason: "Interview Coach Telegram notifications are disabled by Superadmin.",
    };
  }

  if (userSettings && userSettings.telegram_notifications_enabled === false) {
    return {
      ok: false,
      skippedReason: "User disabled Interview Coach Telegram notifications.",
    };
  }

  const isConnectionActive = Boolean(
    conn && conn.connected && conn.is_active !== false && conn.telegram_chat_id
  );
  if (!cfg.enabled || !cfg.botToken || !isConnectionActive || !conn?.telegram_chat_id) {
    return {
      ok: false,
      skippedReason: "Telegram bot is not configured or user Telegram is not connected.",
    };
  }

  const p = params.payload;
  let message = "";

  switch (params.type) {
    case "kit_ready":
      message = [
        "🎯 <b>Interview Prep Kit Ready</b>",
        `Role: <b>${escapeHtml(p.jobTitle || "Target Role")}</b>`,
        `Company: <b>${escapeHtml(p.companyName || "Target Company")}</b>`,
        `Questions Generated: ${p.questionCount ?? 10} (${escapeHtml(p.difficulty || "Intermediate")})`,
        "",
        "Open <b>BENZWELL AI → Interview Coach → Preparation Kits</b> to review questions and start a mock interview.",
      ].join("\n");
      break;

    case "session_completed":
      message = [
        "🏁 <b>Mock Interview Completed</b>",
        `Session: <b>${escapeHtml(p.sessionTitle || "Mock Interview")}</b>`,
        `Practice Score: <b>${p.overallScore ?? 0}/100</b>`,
        p.weakSkills && p.weakSkills.length > 0
          ? `Focus Areas: ${p.weakSkills.slice(0, 3).map(escapeHtml).join(", ")}`
          : "Great momentum — check your detailed rubric breakdown in the dashboard.",
      ].join("\n");
      break;

    case "performance_report":
      message = [
        "📊 <b>Interview Performance Report</b>",
        p.reportText ? escapeHtml(p.reportText.slice(0, 1200)) : "Your latest interview analytics are ready in BENZWELL AI Interview Coach.",
      ].join("\n\n");
      break;

    case "interview_reminder": {
      const offsetLabel =
        p.offsetMinutes && p.offsetMinutes >= 1440
          ? `${Math.round(p.offsetMinutes / 1440)} day(s)`
          : p.offsetMinutes && p.offsetMinutes >= 60
            ? `${Math.round(p.offsetMinutes / 60)} hour(s)`
            : `${p.offsetMinutes ?? 30} minutes`;
      message = [
        "⏰ <b>Upcoming Interview Reminder</b>",
        `Role: <b>${escapeHtml(p.jobTitle || "Interview")}</b> at <b>${escapeHtml(p.companyName || "Company")}</b>`,
        `When: ${escapeHtml(p.scheduledDate || "")} ${escapeHtml(p.scheduledTime || "")} (${escapeHtml(p.timezone || "Asia/Kolkata")})`,
        `Reminder Window: In ~${offsetLabel}`,
        p.locationOrLink ? `Location / Link: ${escapeHtml(p.locationOrLink)}` : "",
        "",
        "Open your Preparation Kit in BENZWELL AI Interview Coach for a quick 10-minute warm-up.",
      ]
        .filter(Boolean)
        .join("\n");
      break;
    }

    case "weakness_detected":
      message = [
        "🧭 <b>Interview Coach Improvement Alert</b>",
        `Recurring areas needing reinforcement: ${(p.weakSkills || ["Structured storytelling"]).slice(0, 4).map(escapeHtml).join(", ")}`,
        "Start a targeted 5-question practice round inside BENZWELL AI Interview Coach.",
      ].join("\n");
      break;

    case "recommended_practice":
      message = [
        "💡 <b>Recommended Interview Practice</b>",
        p.reportText
          ? escapeHtml(p.reportText.slice(0, 1000))
          : "A short targeted mock interview is ready based on your recent practice history.",
      ].join("\n");
      break;
  }

  const sent = await sendTelegramMessageWithRetry(
    cfg.botToken,
    conn.telegram_chat_id,
    message,
    "HTML",
    { fetchImpl: params.fetchImpl }
  );

  const nowIso = new Date().toISOString();
  await persistTelegramReportRecord(admin, {
    user_id: params.userId,
    report_date: nowIso.slice(0, 10),
    report_type: `interview_${params.type}`,
    report_content: message,
    delivery_status: sent.ok ? "sent" : "failed",
    telegram_message_id: sent.result?.message_id ? String(sent.result.message_id) : null,
    error_message: sent.ok ? null : sent.description || "Delivery failed",
    sent_at: sent.ok ? nowIso : null,
  });

  if (!sent.ok) {
    return { ok: false, error: sent.description || "Telegram delivery failed" };
  }
  return { ok: true };
}
