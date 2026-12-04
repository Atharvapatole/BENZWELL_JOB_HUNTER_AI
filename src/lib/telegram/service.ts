import { decryptSecret } from "@/lib/crypto";
import { getPublicEnv, getServerEnv } from "@/lib/env";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export interface TelegramConfig {
  botToken: string;
  botUsername: string;
  webhookSecret: string;
  enabled: boolean;
  webhookConfigured: boolean;
  lastWebhookActivity: string | null;
}

export async function getTelegramConfig(): Promise<TelegramConfig> {
  const env = getServerEnv();
  let botToken = env.TELEGRAM_BOT_TOKEN || "";
  let botUsername = env.TELEGRAM_BOT_USERNAME || "";
  let webhookSecret = env.TELEGRAM_WEBHOOK_SECRET || "";
  let enabled = Boolean(botToken);
  let webhookConfigured = false;
  let lastWebhookActivity: string | null = null;

  const admin = getSupabaseAdminClient();
  if (admin) {
    try {
      const [{ data: cfgRow }, { data: secRow }] = await Promise.all([
        admin.from("admin_settings").select("setting_value").eq("setting_key", "telegram_config").maybeSingle(),
        admin.from("admin_settings").select("setting_value").eq("setting_key", "telegram_secrets").maybeSingle(),
      ]);

      const cfg = (cfgRow?.setting_value as Record<string, unknown> | undefined) || {};
      if (typeof cfg.bot_username === "string" && cfg.bot_username) botUsername = cfg.bot_username;
      if (typeof cfg.enabled === "boolean") enabled = cfg.enabled;
      if (typeof cfg.webhook_configured === "boolean") webhookConfigured = cfg.webhook_configured;
      if (typeof cfg.last_webhook_activity === "string") lastWebhookActivity = cfg.last_webhook_activity;

      const sec = (secRow?.setting_value as Record<string, string> | undefined) || {};
      if (sec.bot_token) {
        try {
          botToken = decryptSecret(sec.bot_token);
        } catch {
          // ignore
        }
      }
      if (sec.webhook_secret) {
        try {
          webhookSecret = decryptSecret(sec.webhook_secret);
        } catch {
          // ignore
        }
      }
    } catch {
      // Fallback to env
    }
  }

  return {
    botToken,
    botUsername: botUsername.replace(/^@/, ""),
    webhookSecret,
    enabled: Boolean(botToken) && enabled,
    webhookConfigured,
    lastWebhookActivity,
  };
}

export async function callTelegramApi<T = unknown>(
  botToken: string,
  method: string,
  payload?: Record<string, unknown>
): Promise<{ ok: boolean; result?: T; description?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(botToken)}/${method}`, {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json" },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    const data = (await res.json()) as { ok: boolean; result?: T; description?: string };
    return data;
  } catch (err) {
    return {
      ok: false,
      description: err instanceof Error ? err.message : "Telegram API request failed",
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function sendTelegramMessage(chatId: string, text: string): Promise<{ ok: boolean; error?: string }> {
  const cfg = await getTelegramConfig();
  if (!cfg.botToken) {
    return { ok: false, error: "Telegram Bot Token is not configured." };
  }
  const res = await callTelegramApi(cfg.botToken, "sendMessage", {
    chat_id: chatId,
    text,
    disable_web_page_preview: true,
  });
  return res.ok ? { ok: true } : { ok: false, error: res.description || "Telegram sendMessage failed" };
}

export async function buildDailyReportForUser(userId: string): Promise<string> {
  const admin = getSupabaseAdminClient();
  if (!admin) throw new Error("SUPABASE_SERVICE_ROLE_KEY required.");

  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const startIso = startOfDay.toISOString();

  const [{ data: profile }, { data: matches }, { data: apps }, { data: notifPrefs }] = await Promise.all([
    admin.from("profiles").select("full_name").eq("id", userId).single(),
    admin
      .from("job_matches")
      .select("*, job:jobs(title, company, location)")
      .eq("user_id", userId)
      .order("match_score", { ascending: false })
      .limit(50),
    admin
      .from("applications")
      .select("*, job:jobs(title, company, location)")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .limit(50),
    admin.from("notification_preferences").select("*").eq("user_id", userId).maybeSingle(),
  ]);

  const userName = (profile?.full_name || "USER").toUpperCase();
  const dateLabel = new Date().toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });

  const allMatches = matches || [];
  const todayMatches = allMatches.filter((m) => m.created_at >= startIso);
  const discoveredCount = todayMatches.length > 0 ? todayMatches.length : allMatches.length;
  const relevantCount = allMatches.filter((m) => m.match_score >= 65).length;
  const dreamCount = allMatches.filter((m) => m.is_dream_company).length;
  const highMatchCount = allMatches.filter((m) => m.match_score >= 85).length;

  const allApps = apps || [];
  const submittedToday = allApps.filter(
    (a) => a.application_status === "Applied" && (a.submitted_at || "") >= startIso
  ).length;
  const awaitingApproval = allApps.filter((a) => a.application_status === "Awaiting Approval").length;
  const failedApps = allApps.filter((a) => a.application_status === "Application Failed").length;
  const manualRequired = allApps.filter((a) => a.application_status === "Manual Action Required").length;

  const appStatusByJobId = new Map(allApps.map((a) => [a.job_id, a.application_status]));
  const topOpportunities = allMatches.slice(0, 3);
  const appUrl = getPublicEnv().NEXT_PUBLIC_APP_URL;

  const lines: string[] = [
    "━━━━━━━━━━━━━━━━━━",
    "BENZWELL AI – DAILY JOB REPORT",
    "━━━━━━━━━━━━━━━━━━",
    "",
    `Hello, ${userName}!`,
    "",
    "Your AI Job Hunter report is ready.",
    `DATE: ${dateLabel}`,
    "",
  ];

  if (notifPrefs?.include_stats !== false) {
    lines.push(
      "JOB DISCOVERY",
      `• Jobs matched: ${discoveredCount}`,
      `• Relevant jobs (65%+): ${relevantCount}`,
      ...(notifPrefs?.include_dream_companies !== false ? [`• Dream company jobs: ${dreamCount}`] : []),
      `• High-match jobs (85%+): ${highMatchCount}`,
      "",
      "APPLICATION SUMMARY",
      `• Applications submitted today: ${submittedToday}`,
      `• Awaiting approval: ${awaitingApproval}`,
      ...(notifPrefs?.include_failed_apps !== false ? [`• Failed applications: ${failedApps}`] : []),
      `• Manual action required: ${manualRequired}`,
      ""
    );
  }

  if (notifPrefs?.include_job_details !== false && topOpportunities.length > 0) {
    lines.push("TOP COMPANY OPPORTUNITIES", "");
    topOpportunities.forEach((m, idx) => {
      const status = appStatusByJobId.get(m.job_id) || "Matched";
      const jobInfo = m.job as { company?: string; title?: string; location?: string } | null;
      lines.push(
        `${idx + 1}. ${jobInfo?.company || "Company"}`,
        `Position: ${jobInfo?.title || "Role"}`,
        `Match: ${m.match_score}%`,
        `Location: ${jobInfo?.location || "Unspecified"}`,
        `Status: ${status}`,
        ""
      );
    });
  } else if (topOpportunities.length === 0) {
    lines.push("No matched opportunities recorded yet. Run a job discovery scan from your dashboard.", "");
  }

  lines.push(
    "━━━━━━━━━━━━━━━━━━",
    `TOTAL APPLICATIONS TODAY: ${submittedToday}`,
    "",
    "Open Dashboard:",
    `${appUrl}/dashboard`,
    "━━━━━━━━━━━━━━━━━━"
  );

  return lines.join("\n");
}

export async function sendDailyReportToUser(
  userId: string,
  reportType: "daily" | "test" | "instant" = "daily"
): Promise<{ ok: boolean; error?: string; reportContent?: string }> {
  const admin = getSupabaseAdminClient();
  if (!admin) return { ok: false, error: "Supabase admin not configured" };

  const { data: conn } = await admin
    .from("telegram_connections")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();

  if (!conn?.connected || !conn.telegram_chat_id) {
    return { ok: false, error: "Telegram is not connected for this user." };
  }

  const reportContent = await buildDailyReportForUser(userId);
  const sendRes = await sendTelegramMessage(conn.telegram_chat_id, reportContent);

  await admin.from("telegram_reports").insert({
    user_id: userId,
    report_date: new Date().toISOString().slice(0, 10),
    report_type: reportType,
    report_content: reportContent,
    delivery_status: sendRes.ok ? "sent" : "failed",
    error_message: sendRes.error ?? null,
    sent_at: sendRes.ok ? new Date().toISOString() : null,
  });

  return { ok: sendRes.ok, error: sendRes.error, reportContent };
}
