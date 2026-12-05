import { NextResponse } from "next/server";
import { timingSafeEqualStr } from "@/lib/crypto";
import { getServerEnv } from "@/lib/env";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { runJobDiscoveryForUser } from "@/lib/jobs/discovery";
import { prepareApplicationForJob, getTodayApplicationCount } from "@/lib/applications/engine";
import { sendDailyReportToUser } from "@/lib/telegram/service";

function isAuthorizedCron(request: Request): boolean {
  const env = getServerEnv();
  const secret = env.CRON_SECRET || env.WORKER_SHARED_SECRET;
  if (!secret) return false;

  const authHeader = request.headers.get("authorization") || "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const headerSecret = request.headers.get("x-cron-secret") || "";

  if (bearer && timingSafeEqualStr(bearer, secret)) return true;
  if (headerSecret && timingSafeEqualStr(headerSecret, secret)) return true;
  return false;
}

export async function POST(request: Request) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: "Unauthorized cron trigger" }, { status: 401 });
  }

  const admin = getSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY not configured" }, { status: 503 });
  }

  const body = await request.json().catch(() => ({}));
  const mode = String((body as { mode?: string }).mode || "all"); // 'discover' | 'report' | 'all'
  const todayKey = new Date().toISOString().slice(0, 10);

  // Check global pause switch
  const { data: globalRow } = await admin
    .from("admin_settings")
    .select("setting_value")
    .eq("setting_key", "global_automation")
    .maybeSingle();

  const globalCfg = (globalRow?.setting_value as Record<string, unknown> | undefined) || {};
  if (globalCfg.global_pause === true) {
    return NextResponse.json({
      skipped: true,
      reason: "Global automation is paused by Superadmin.",
    });
  }

  // Handle dead-lettering of exhausted tasks
  await admin
    .from("ai_tasks")
    .update({ status: "dead_letter" })
    .eq("status", "retrying")
    .gte("retry_count", 3);

  const { data: activePrefs } = await admin
    .from("job_preferences")
    .select("user_id, auto_search_enabled, auto_prepare_enabled, daily_application_limit, min_match_score")
    .eq("agent_active", true);

  const summary: Array<{
    userId: string;
    discovered?: number;
    prepared?: number;
    reportSent?: boolean;
    skippedReason?: string;
    error?: string;
  }> = [];

  for (const pref of activePrefs || []) {
    const userId = pref.user_id;
    const idempotencyKey = `cron:${mode}:${userId}:${todayKey}`;

    // Idempotency lock
    const { data: existingTask } = await admin
      .from("ai_tasks")
      .select("id, status")
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();

    if (existingTask) {
      summary.push({ userId, skippedReason: `Already processed (${existingTask.status})` });
      continue;
    }

    const { data: lockRow } = await admin
      .from("ai_tasks")
      .insert({
        user_id: userId,
        task_type: `cron_${mode}`,
        status: "running",
        idempotency_key: idempotencyKey,
        started_at: new Date().toISOString(),
        locked_until: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      })
      .select("id")
      .single();

    try {
      const { data: profile } = await admin
        .from("profiles")
        .select("account_status, automation_suspended")
        .eq("id", userId)
        .single();

      if (profile?.account_status === "suspended" || profile?.automation_suspended) {
        if (lockRow?.id) {
          await admin.from("ai_tasks").update({ status: "cancelled" }).eq("id", lockRow.id);
        }
        summary.push({ userId, skippedReason: "User account or automation suspended" });
        continue;
      }

      let discovered = 0;
      let prepared = 0;
      let reportSent = false;

      if ((mode === "discover" || mode === "all") && pref.auto_search_enabled) {
        const res = await runJobDiscoveryForUser(userId);
        discovered = res.discoveredCount;
      }

      if (
        (mode === "discover" || mode === "all") &&
        pref.auto_prepare_enabled &&
        globalCfg.resume_generation_enabled !== false
      ) {
        const todayCount = await getTodayApplicationCount(userId);
        const remainingQuota = Math.max(0, (pref.daily_application_limit ?? 10) - todayCount);
        const maxToPrepare = Math.min(remainingQuota, 5);

        if (maxToPrepare > 0) {
          const { data: topMatches } = await admin
            .from("job_matches")
            .select("job_id, match_score, is_dream_company")
            .eq("user_id", userId)
            .gte("match_score", pref.min_match_score ?? 65)
            .order("match_score", { ascending: false })
            .order("is_dream_company", { ascending: false })
            .limit(maxToPrepare * 2);

          for (const m of topMatches || []) {
            if (prepared >= maxToPrepare) break;
            try {
              const prep = await prepareApplicationForJob({ userId, jobId: m.job_id });
              if (prep.created) prepared++;
            } catch {
              // Skip individual job preparation failure
            }
          }
        }
      }

      if (mode === "report" || mode === "all") {
        const { data: notif } = await admin
          .from("notification_preferences")
          .select("telegram_daily_enabled")
          .eq("user_id", userId)
          .maybeSingle();

        if (notif?.telegram_daily_enabled !== false) {
          const rep = await sendDailyReportToUser(userId, "daily");
          reportSent = rep.ok;
        }
      }

      if (lockRow?.id) {
        await admin
          .from("ai_tasks")
          .update({
            status: "completed",
            completed_at: new Date().toISOString(),
            result_data: { discovered, prepared, reportSent },
          })
          .eq("id", lockRow.id);
      }

      summary.push({ userId, discovered, prepared, reportSent });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Cron user processing error";
      if (lockRow?.id) {
        await admin
          .from("ai_tasks")
          .update({ status: "failed", error_message: msg, completed_at: new Date().toISOString() })
          .eq("id", lockRow.id);
      }
      summary.push({ userId, error: msg });
    }
  }

  return NextResponse.json({
    success: true,
    mode,
    processedUsers: summary.length,
    summary,
  });
}

export async function GET(request: Request) {
  return POST(request);
}
