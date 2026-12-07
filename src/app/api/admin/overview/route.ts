import { NextResponse } from "next/server";
import { requireSuperadmin } from "@/lib/auth/admin-guard";
import { maskSecret } from "@/lib/crypto";
import { loadProviderConfigs, loadRoutingConfig } from "@/lib/ai/router";
import { getTelegramConfig } from "@/lib/telegram/service";

export async function GET() {
  const guard = await requireSuperadmin();
  if (!guard.ok) return guard.response;
  const { admin } = guard;

  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const startIso = startOfDay.toISOString();

  const [
    { count: totalUsers },
    { count: activeUsers },
    { count: totalResumes },
    { count: totalJobs },
    { count: totalApps },
    { count: appliedApps },
    { count: failedApps },
    { count: telegramUsers },
    { count: activeTasks },
    { count: aiRequestsToday },
    { count: providerErrorsToday },
    { data: providerHealth },
    { data: jobSources },
    { data: globalSettingsRow },
    { data: recentUsage },
    { data: recentTasks },
    { data: recentAudit },
    { data: recentReports },
    providerConfigs,
    telegramCfg,
    aiRoutingConfig,
  ] = await Promise.all([
    admin.from("profiles").select("*", { count: "exact", head: true }),
    admin.from("profiles").select("*", { count: "exact", head: true }).eq("account_status", "active"),
    admin.from("resumes").select("*", { count: "exact", head: true }),
    admin.from("jobs").select("*", { count: "exact", head: true }),
    admin.from("applications").select("*", { count: "exact", head: true }),
    admin.from("applications").select("*", { count: "exact", head: true }).eq("application_status", "Applied"),
    admin.from("applications").select("*", { count: "exact", head: true }).eq("application_status", "Application Failed"),
    admin.from("telegram_connections").select("*", { count: "exact", head: true }).eq("connected", true),
    admin.from("ai_tasks").select("*", { count: "exact", head: true }).in("status", ["queued", "running", "retrying"]),
    admin.from("ai_usage").select("*", { count: "exact", head: true }).gte("created_at", startIso),
    admin.from("ai_usage").select("*", { count: "exact", head: true }).eq("success", false).gte("created_at", startIso),
    admin.from("provider_health").select("*").order("priority", { ascending: true }),
    admin.from("job_source_configs").select("*").order("source_key", { ascending: true }),
    admin.from("admin_settings").select("setting_value").eq("setting_key", "global_automation").maybeSingle(),
    admin.from("ai_usage").select("*").order("created_at", { ascending: false }).limit(25),
    admin.from("ai_tasks").select("*").order("created_at", { ascending: false }).limit(25),
    admin.from("audit_logs").select("*").order("created_at", { ascending: false }).limit(25),
    admin.from("telegram_reports").select("*").order("created_at", { ascending: false }).limit(20),
    loadProviderConfigs(),
    getTelegramConfig(),
    loadRoutingConfig(),
  ]);

  const maskedKeys: Record<string, { configured: boolean; masked: string }> = {};
  for (const cfg of providerConfigs) {
    maskedKeys[cfg.provider] = {
      configured: Boolean(cfg.apiKey),
      masked: maskSecret(cfg.apiKey),
    };
  }

  return NextResponse.json({
    metrics: {
      totalUsers: totalUsers ?? 0,
      activeUsers: activeUsers ?? 0,
      totalResumes: totalResumes ?? 0,
      totalJobs: totalJobs ?? 0,
      totalApplications: totalApps ?? 0,
      successfulApplications: appliedApps ?? 0,
      failedApplications: failedApps ?? 0,
      telegramConnectedUsers: telegramUsers ?? 0,
      activeAiTasks: activeTasks ?? 0,
      aiRequestsToday: aiRequestsToday ?? 0,
      providerErrorsToday: providerErrorsToday ?? 0,
    },
    providerHealth: providerHealth || [],
    providerKeysMasked: maskedKeys,
    telegram: {
      configured: Boolean(telegramCfg.botToken),
      tokenMasked: maskSecret(telegramCfg.botToken),
      botUsername: telegramCfg.botUsername,
      enabled: telegramCfg.enabled,
      webhookConfigured: telegramCfg.webhookConfigured,
      webhookUrl: telegramCfg.webhookUrl,
      lastWebhookActivity: telegramCfg.lastWebhookActivity,
      hasWebhookSecret: Boolean(telegramCfg.webhookSecret),
    },
    jobSources: jobSources || [],
    globalAutomation: globalSettingsRow?.setting_value || {},
    aiRoutingConfig,
    logs: {
      aiUsage: recentUsage || [],
      aiTasks: recentTasks || [],
      auditLogs: recentAudit || [],
      telegramReports: recentReports || [],
    },
  });
}
