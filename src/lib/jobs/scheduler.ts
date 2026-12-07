import crypto from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { prepareApplicationForJob, getTodayApplicationCount } from "@/lib/applications/engine";
import { sendDailyReportToUser } from "@/lib/telegram/service";
import type { JobSourceAdapter } from "./adapters/types";
import { runJobDiscoveryForUser, validateUserReadinessForDiscovery } from "./discovery";
import type { JobDiscoveryTaskRecord } from "@/types/database";

export interface DailySchedulerConfig {
  enabled: boolean;
  time: string; // HH:mm in `timezone`, default "08:00"
  timezone: string; // IANA timezone, default "Asia/Kolkata"
  catchup_enabled: boolean;
  cron_schedule_utc: string;
}

export const DEFAULT_SCHEDULER_CONFIG: DailySchedulerConfig = {
  enabled: true,
  time: "08:00",
  timezone: "Asia/Kolkata",
  catchup_enabled: true,
  cron_schedule_utc: "30 2 * * *",
};

function getZonedParts(date: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
} {
  try {
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    const parts = fmt.formatToParts(date);
    const map: Record<string, string> = {};
    for (const p of parts) {
      map[p.type] = p.value;
    }
    return {
      year: Number(map.year),
      month: Number(map.month),
      day: Number(map.day),
      hour: Number(map.hour) % 24,
      minute: Number(map.minute),
    };
  } catch {
    return {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
      hour: date.getUTCHours(),
      minute: date.getUTCMinutes(),
    };
  }
}

export function getZonedDateKey(date: Date = new Date(), timeZone = "Asia/Kolkata"): string {
  const p = getZonedParts(date, timeZone);
  return `${String(p.year).padStart(4, "0")}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/**
 * Computes the next UTC execution timestamp for `HH:mm` in `timeZone` cleanly across DST boundaries.
 */
export function getNextScheduledExecution(
  time = "08:00",
  timeZone = "Asia/Kolkata",
  now: Date = new Date()
): string {
  const [targetHourStr, targetMinStr] = time.split(":");
  const targetHour = Math.min(23, Math.max(0, Number(targetHourStr) || 8));
  const targetMin = Math.min(59, Math.max(0, Number(targetMinStr) || 0));

  // Search forward in 15-minute increments up to 48 hours to find the exact wall-clock match,
  // then fine-tune to the exact minute. Works across all IANA timezones & DST shifts.
  const startMs = Math.ceil(now.getTime() / 60_000) * 60_000 + 60_000;
  for (let offsetMin = 0; offsetMin <= 48 * 60; offsetMin += 15) {
    const candidate = new Date(startMs + offsetMin * 60_000);
    const p = getZonedParts(candidate, timeZone);
    const diffMinutes = p.hour * 60 + p.minute - (targetHour * 60 + targetMin);
    if (Math.abs(diffMinutes) < 15) {
      const exact = new Date(candidate.getTime() - diffMinutes * 60_000);
      if (exact.getTime() > now.getTime()) {
        return exact.toISOString();
      }
    }
  }

  return new Date(now.getTime() + 24 * 60 * 60_000).toISOString();
}

export async function loadSchedulerConfig(admin: SupabaseClient): Promise<{
  scheduler: DailySchedulerConfig;
  globalPaused: boolean;
  globalCfg: Record<string, unknown>;
}> {
  const { data } = await admin
    .from("admin_settings")
    .select("setting_key, setting_value")
    .in("setting_key", ["daily_scheduler", "global_automation"]);

  let schedRaw: Record<string, unknown> = {};
  let globalRaw: Record<string, unknown> = {};
  for (const row of data || []) {
    if (row.setting_key === "daily_scheduler" && row.setting_value) {
      schedRaw = row.setting_value as Record<string, unknown>;
    }
    if (row.setting_key === "global_automation" && row.setting_value) {
      globalRaw = row.setting_value as Record<string, unknown>;
    }
  }

  const scheduler: DailySchedulerConfig = {
    enabled: schedRaw.enabled !== false,
    time: typeof schedRaw.time === "string" && schedRaw.time ? schedRaw.time : DEFAULT_SCHEDULER_CONFIG.time,
    timezone:
      typeof schedRaw.timezone === "string" && schedRaw.timezone
        ? schedRaw.timezone
        : DEFAULT_SCHEDULER_CONFIG.timezone,
    catchup_enabled: schedRaw.catchup_enabled !== false,
    cron_schedule_utc:
      typeof schedRaw.cron_schedule_utc === "string" && schedRaw.cron_schedule_utc
        ? schedRaw.cron_schedule_utc
        : DEFAULT_SCHEDULER_CONFIG.cron_schedule_utc,
  };

  return {
    scheduler,
    globalPaused: Boolean(globalRaw.global_pause),
    globalCfg: globalRaw,
  };
}

export interface EnqueueDailyResult {
  skipped?: boolean;
  reason?: string;
  schedulerRunId?: string | null;
  scheduleDate: string;
  eligibleUsersCount: number;
  tasksCreatedCount: number;
  needsSetupCount: number;
}

export async function enqueueDailyDiscoveryTasks(params?: {
  admin?: SupabaseClient;
  triggerSource?: string;
  isCatchup?: boolean;
  scheduleDateOverride?: string;
  forceManual?: boolean;
}): Promise<EnqueueDailyResult> {
  const admin = params?.admin ?? getSupabaseAdminClient();
  if (!admin) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY not configured");
  }

  const { scheduler, globalPaused } = await loadSchedulerConfig(admin);
  const triggerSource = params?.triggerSource || "vercel_cron";
  const isCatchup = Boolean(params?.isCatchup);
  const scheduleDate =
    params?.scheduleDateOverride || getZonedDateKey(new Date(), scheduler.timezone);

  if (globalPaused && !params?.forceManual) {
    return {
      skipped: true,
      reason: "Global automation is paused by Superadmin.",
      scheduleDate,
      eligibleUsersCount: 0,
      tasksCreatedCount: 0,
      needsSetupCount: 0,
    };
  }

  if (!scheduler.enabled && !params?.forceManual) {
    return {
      skipped: true,
      reason: "Scheduled daily discovery is paused by Superadmin.",
      scheduleDate,
      eligibleUsersCount: 0,
      tasksCreatedCount: 0,
      needsSetupCount: 0,
    };
  }

  const runKey = params?.forceManual
    ? `manual:${scheduleDate}:${crypto.randomUUID().slice(0, 8)}`
    : `daily:${scheduleDate}`;

  if (!params?.forceManual) {
    const { data: existingRun } = await admin
      .from("scheduler_runs")
      .select("id, status")
      .eq("run_key", runKey)
      .maybeSingle();

    if (existingRun) {
      return {
        skipped: true,
        reason: `Daily discovery run already exists for ${scheduleDate} (${existingRun.status}).`,
        schedulerRunId: existingRun.id,
        scheduleDate,
        eligibleUsersCount: 0,
        tasksCreatedCount: 0,
        needsSetupCount: 0,
      };
    }
  }

  const { data: runRow, error: runErr } = await admin
    .from("scheduler_runs")
    .insert({
      schedule_date: scheduleDate,
      run_key: runKey,
      trigger_source: triggerSource,
      timezone: scheduler.timezone,
      status: "running",
      is_catchup: isCatchup,
    })
    .select("id")
    .maybeSingle();

  if (runErr) {
    return {
      skipped: true,
      reason: `Could not create scheduler run lock: ${runErr.message}`,
      scheduleDate,
      eligibleUsersCount: 0,
      tasksCreatedCount: 0,
      needsSetupCount: 0,
    };
  }

  const schedulerRunId = runRow?.id ?? null;

  // Find active opted-in users
  const { data: activePrefs } = await admin
    .from("job_preferences")
    .select("user_id, auto_search_enabled, agent_active, preferred_timezone, search_schedule_time")
    .eq("agent_active", true);

  let eligibleUsersCount = 0;
  let tasksCreatedCount = 0;
  let needsSetupCount = 0;
  const nextRunIso = getNextScheduledExecution(scheduler.time, scheduler.timezone);

  for (const pref of activePrefs || []) {
    if (pref.auto_search_enabled === false) continue;

    const { data: prof } = await admin
      .from("profiles")
      .select("account_status, automation_suspended, onboarding_completed")
      .eq("id", pref.user_id)
      .maybeSingle();

    if (!prof || prof.account_status !== "active" || prof.automation_suspended) {
      continue;
    }

    const readiness = await validateUserReadinessForDiscovery(admin, pref.user_id);

    if (!readiness.ready || !prof.onboarding_completed) {
      needsSetupCount++;
      const setupKey = `daily-setup:${pref.user_id}:${scheduleDate}`;
      const { data: existingSetup } = await admin
        .from("job_discovery_tasks")
        .select("id")
        .eq("idempotency_key", setupKey)
        .maybeSingle();

      if (!existingSetup) {
        await admin.from("job_discovery_tasks").insert({
          user_id: pref.user_id,
          scheduler_run_id: schedulerRunId,
          trigger_source: triggerSource,
          schedule_date: scheduleDate,
          idempotency_key: setupKey,
          status: "needs_setup",
          progress_step: "needs_setup",
          progress_message:
            readiness.message || "Complete onboarding and upload a resume to enable daily search.",
          progress_percent: 0,
        });
      }
      continue;
    }

    eligibleUsersCount++;
    const idempotencyKey = params?.forceManual
      ? `manual-discovery:${pref.user_id}:${scheduleDate}:${crypto.randomUUID().slice(0, 8)}`
      : `daily-discovery:${pref.user_id}:${scheduleDate}`;

    const { data: existingTask } = await admin
      .from("job_discovery_tasks")
      .select("id")
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();

    if (!existingTask) {
      const { error: taskInsErr } = await admin.from("job_discovery_tasks").insert({
        user_id: pref.user_id,
        scheduler_run_id: schedulerRunId,
        trigger_source: triggerSource,
        schedule_date: scheduleDate,
        idempotency_key: idempotencyKey,
        status: "pending",
        progress_step: "queued",
        progress_message: "Scheduled for daily personalized job discovery",
        progress_percent: 0,
      });
      if (!taskInsErr) {
        tasksCreatedCount++;
      }
    }

    await admin
      .from("job_preferences")
      .update({ next_run_at: nextRunIso })
      .eq("user_id", pref.user_id);
  }

  if (schedulerRunId) {
    await admin
      .from("scheduler_runs")
      .update({
        eligible_users_count: eligibleUsersCount,
        tasks_created_count: tasksCreatedCount,
        ...(tasksCreatedCount === 0
          ? {
              status: "completed",
              completed_at: new Date().toISOString(),
            }
          : {}),
      })
      .eq("id", schedulerRunId);
  }

  return {
    schedulerRunId,
    scheduleDate,
    eligibleUsersCount,
    tasksCreatedCount,
    needsSetupCount,
  };
}

export async function claimNextDiscoveryTask(
  admin: SupabaseClient,
  workerId: string,
  leaseSeconds = 180
): Promise<JobDiscoveryTaskRecord | null> {
  const rpcRes = await admin.rpc("claim_next_discovery_task", {
    p_worker_id: workerId,
    p_lease_seconds: leaseSeconds,
  });

  if (!rpcRes.error && Array.isArray(rpcRes.data) && rpcRes.data.length > 0) {
    return rpcRes.data[0] as JobDiscoveryTaskRecord;
  }

  const rpcMissing =
    rpcRes.error &&
    (rpcRes.error.code === "PGRST202" ||
      rpcRes.error.code === "42883" ||
      rpcRes.error.message.includes("claim_next_discovery_task"));

  if (rpcRes.error && !rpcMissing) {
    throw new Error(`Task claim RPC failed: ${rpcRes.error.message}`);
  }

  // Conditional atomic JS fallback if RPC is unavailable
  const nowIso = new Date().toISOString();
  const { data: candidates } = await admin
    .from("job_discovery_tasks")
    .select("*")
    .in("status", ["pending", "retry_scheduled"])
    .order("created_at", { ascending: true })
    .limit(10);

  for (const cand of candidates || []) {
    if (
      cand.status === "retry_scheduled" &&
      cand.next_retry_at &&
      new Date(cand.next_retry_at).getTime() > Date.now()
    ) {
      continue;
    }

    const leaseUntil = new Date(Date.now() + leaseSeconds * 1000).toISOString();
    const { data: claimed } = await admin
      .from("job_discovery_tasks")
      .update({
        status: "processing",
        locked_by: workerId,
        locked_at: nowIso,
        locked_until: leaseUntil,
        started_at: cand.started_at || nowIso,
        progress_step: "loading_profile",
        progress_message: "Loading uploaded resume and preferences...",
      })
      .eq("id", cand.id)
      .eq("status", cand.status)
      .select("*")
      .maybeSingle();

    if (claimed) {
      return claimed as JobDiscoveryTaskRecord;
    }
  }

  return null;
}

export async function processQueuedDiscoveryTasks(options?: {
  admin?: SupabaseClient;
  workerId?: string;
  maxTasks?: number;
  timeBudgetMs?: number;
  sendReports?: boolean;
  adaptersOverride?: JobSourceAdapter[];
  telegramFetchImpl?: typeof fetch;
}): Promise<{
  processedCount: number;
  completedCount: number;
  retriedCount: number;
  failedCount: number;
  reportsSent: number;
  reportsFailed: number;
  timeBudgetReached: boolean;
}> {
  const admin = options?.admin ?? getSupabaseAdminClient();
  if (!admin) throw new Error("SUPABASE_SERVICE_ROLE_KEY not configured");

  const workerId = options?.workerId || `worker-${crypto.randomUUID().slice(0, 8)}`;
  const maxTasks = options?.maxTasks ?? 25;
  const timeBudgetMs = options?.timeBudgetMs ?? 42_000;
  const startedAt = Date.now();
  const sendReports = options?.sendReports !== false;

  let processedCount = 0;
  let completedCount = 0;
  let retriedCount = 0;
  let failedCount = 0;
  let reportsSent = 0;
  let reportsFailed = 0;
  let timeBudgetReached = false;
  const touchedRunIds = new Set<string>();

  const { globalCfg } = await loadSchedulerConfig(admin);

  while (processedCount < maxTasks) {
    if (Date.now() - startedAt >= timeBudgetMs) {
      timeBudgetReached = true;
      break;
    }

    const task = await claimNextDiscoveryTask(admin, workerId, 180);
    if (!task) break;

    processedCount++;
    if (task.scheduler_run_id) touchedRunIds.add(task.scheduler_run_id);

    try {
      const summary = await runJobDiscoveryForUser(task.user_id, {
        admin,
        discoveryTaskId: task.id,
        adaptersOverride: options?.adaptersOverride,
      });

      // Optionally prepare applications within quota for automated scheduled/cron runs
      const { data: userPrefs } = await admin
        .from("job_preferences")
        .select("auto_prepare_enabled, daily_application_limit, min_match_score")
        .eq("user_id", task.user_id)
        .maybeSingle();

      if (
        task.trigger_source !== "manual" &&
        userPrefs?.auto_prepare_enabled &&
        globalCfg.resume_generation_enabled !== false
      ) {
        try {
          const todayCount = await getTodayApplicationCount(task.user_id);
          const remainingQuota = Math.max(
            0,
            (userPrefs.daily_application_limit ?? 10) - todayCount
          );
          const maxPrep = Math.min(remainingQuota, 3);
          if (maxPrep > 0) {
            const { data: topMatches } = await admin
              .from("job_matches")
              .select("job_id")
              .eq("user_id", task.user_id)
              .eq("eligible", true)
              .gte("match_score", Math.max(50, userPrefs.min_match_score ?? 65))
              .order("match_score", { ascending: false })
              .limit(maxPrep * 2);

            let prepDone = 0;
            for (const m of topMatches || []) {
              if (prepDone >= maxPrep) break;
              const prep = await prepareApplicationForJob({ userId: task.user_id, jobId: m.job_id });
              if (prep.created) prepDone++;
            }
          }
        } catch {
          // Application preparation failure must never fail discovery or daily report delivery
        }
      }

      let reportSent = false;
      let reportError: string | null = null;
      if (sendReports && task.trigger_source !== "manual") {
        const { data: notif } = await admin
          .from("notification_preferences")
          .select("telegram_daily_enabled")
          .eq("user_id", task.user_id)
          .maybeSingle();

        if (notif?.telegram_daily_enabled !== false) {
          const rep = await sendDailyReportToUser(task.user_id, "daily", {
            admin,
            fetchImpl: options?.telegramFetchImpl,
            context: {
              discoveredCount: summary.discoveredCount,
              relevantCount: summary.relevantCount,
              sourceErrors: summary.sourceErrors,
            },
          });
          reportSent = rep.ok;
          reportError = rep.error || null;
          if (rep.ok) reportsSent++;
          else if (!rep.deliveryUnavailable) reportsFailed++;
        }
      }

      await admin
        .from("job_discovery_tasks")
        .update({
          status: "completed",
          progress_step: "completed",
          progress_message: `Saved ${summary.relevantCount} qualifying matches out of ${summary.discoveredCount} listings.`,
          progress_percent: 100,
          completed_at: new Date().toISOString(),
          locked_by: null,
          locked_until: null,
          discovered_count: summary.discoveredCount,
          relevant_count: summary.relevantCount,
          excellent_count: summary.excellentCount,
          good_count: summary.goodCount,
          dream_count: summary.dreamMatchesCount,
          source_summary: {
            sourcesQueried: summary.sourcesQueried,
            sourceErrors: summary.sourceErrors,
          },
          report_sent: reportSent,
          report_error: reportError,
          error_message: null,
        })
        .eq("id", task.id);

      completedCount++;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "Job discovery worker failed";
      const nextRetryCount = (task.retry_count || 0) + 1;
      const maxRetries = task.max_retries || 3;

      if (nextRetryCount < maxRetries) {
        const backoffMs = 60_000 * Math.pow(3, nextRetryCount - 1);
        await admin
          .from("job_discovery_tasks")
          .update({
            status: "retry_scheduled",
            retry_count: nextRetryCount,
            next_retry_at: new Date(Date.now() + backoffMs).toISOString(),
            progress_step: "retry_scheduled",
            progress_message: `Temporary error, retry #${nextRetryCount} scheduled.`,
            error_message: errMsg,
            locked_by: null,
            locked_until: null,
          })
          .eq("id", task.id);
        retriedCount++;
      } else {
        await admin
          .from("job_discovery_tasks")
          .update({
            status: "failed",
            retry_count: nextRetryCount,
            progress_step: "failed",
            progress_message: errMsg,
            error_message: errMsg,
            completed_at: new Date().toISOString(),
            locked_by: null,
            locked_until: null,
          })
          .eq("id", task.id);

        if (sendReports && task.trigger_source !== "manual") {
          await sendDailyReportToUser(task.user_id, "error", {
            admin,
            fetchImpl: options?.telegramFetchImpl,
            force: true,
            context: { failedCompletely: true, failureReason: errMsg },
          }).catch(() => undefined);
        }
        failedCount++;
      }
    }
  }

  // Finalize scheduler_runs stats cleanly
  for (const runId of touchedRunIds) {
    const { data: runTasks } = await admin
      .from("job_discovery_tasks")
      .select("status, report_sent, report_error")
      .eq("scheduler_run_id", runId);

    const list = runTasks || [];
    const pendingOrActive = list.filter((t) =>
      ["pending", "processing", "retry_scheduled"].includes(t.status)
    ).length;
    const comp = list.filter((t) => t.status === "completed").length;
    const fail = list.filter((t) => t.status === "failed").length;
    const rSent = list.filter((t) => t.report_sent).length;
    const rFail = list.filter((t) => !t.report_sent && t.report_error).length;

    const finalRunStatus =
      pendingOrActive > 0
        ? "running"
        : fail > 0 && comp === 0
          ? "failed"
          : fail > 0
            ? "partial"
            : "completed";

    await admin
      .from("scheduler_runs")
      .update({
        status: finalRunStatus,
        tasks_completed_count: comp,
        tasks_failed_count: fail,
        reports_sent_count: rSent,
        reports_failed_count: rFail,
        ...(pendingOrActive === 0 ? { completed_at: new Date().toISOString() } : {}),
      })
      .eq("id", runId);
  }

  return {
    processedCount,
    completedCount,
    retriedCount,
    failedCount,
    reportsSent,
    reportsFailed,
    timeBudgetReached,
  };
}

/**
 * Checks whether today's scheduled daily run was missed (past configured time + 15 min grace)
 * and triggers a safe catch-up execution without duplicating already-ran dates.
 */
export async function checkAndRunMissedDailyCatchup(options?: {
  admin?: SupabaseClient;
  now?: Date;
  adaptersOverride?: JobSourceAdapter[];
  telegramFetchImpl?: typeof fetch;
}): Promise<{
  catchupTriggered: boolean;
  reason: string;
  enqueueResult?: EnqueueDailyResult;
  processResult?: Awaited<ReturnType<typeof processQueuedDiscoveryTasks>>;
}> {
  const admin = options?.admin ?? getSupabaseAdminClient();
  if (!admin) throw new Error("SUPABASE_SERVICE_ROLE_KEY not configured");

  const now = options?.now ?? new Date();
  const { scheduler, globalPaused } = await loadSchedulerConfig(admin);

  if (globalPaused || !scheduler.enabled || !scheduler.catchup_enabled) {
    return { catchupTriggered: false, reason: "Scheduler or catch-up is disabled." };
  }

  const todayKey = getZonedDateKey(now, scheduler.timezone);
  const parts = getZonedParts(now, scheduler.timezone);
  const [hStr, mStr] = scheduler.time.split(":");
  const scheduledMins = (Number(hStr) || 8) * 60 + (Number(mStr) || 0);
  const currentMins = parts.hour * 60 + parts.minute;

  // Determine target date to check: today if past scheduled time + 15m, else yesterday
  let targetDateKey = todayKey;
  if (currentMins < scheduledMins + 15) {
    const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    targetDateKey = getZonedDateKey(yesterday, scheduler.timezone);
  }

  const { data: existingRun } = await admin
    .from("scheduler_runs")
    .select("id, status")
    .eq("run_key", `daily:${targetDateKey}`)
    .maybeSingle();

  if (existingRun) {
    // Still process any leftover pending or retry-due tasks!
    const proc = await processQueuedDiscoveryTasks({
      admin,
      timeBudgetMs: 38_000,
      adaptersOverride: options?.adaptersOverride,
      telegramFetchImpl: options?.telegramFetchImpl,
    });
    return {
      catchupTriggered: false,
      reason: `Schedule for ${targetDateKey} already exists (${existingRun.status}); processed ${proc.processedCount} pending/retry tasks.`,
      processResult: proc,
    };
  }

  const enqueueResult = await enqueueDailyDiscoveryTasks({
    admin,
    triggerSource: "catchup",
    isCatchup: true,
    scheduleDateOverride: targetDateKey,
  });

  const processResult = await processQueuedDiscoveryTasks({
    admin,
    timeBudgetMs: 38_000,
    adaptersOverride: options?.adaptersOverride,
    telegramFetchImpl: options?.telegramFetchImpl,
  });

  return {
    catchupTriggered: true,
    reason: `Caught up missed daily run for ${targetDateKey}.`,
    enqueueResult,
    processResult,
  };
}
