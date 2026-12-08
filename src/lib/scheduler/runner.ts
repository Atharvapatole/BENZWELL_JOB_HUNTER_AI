import crypto from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { processAutomatedApplicationForMatch } from "@/lib/applications/engine";
import type { JobSourceAdapter } from "@/lib/jobs/adapters/types";
import { runJobDiscoveryForUser, validateUserReadinessForDiscovery } from "@/lib/jobs/discovery";
import { enqueueUserExecutionViaQStash } from "@/lib/scheduler/qstash";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { sendDailyReportToUser } from "@/lib/telegram/service";
import type { ScheduledJobRunRecord, UserJobScheduleRecord } from "@/types/database";

export function logSchedulerEvent(
  level: "info" | "warn" | "error",
  event: string,
  meta?: Record<string, unknown>
): void {
  const payload = {
    ts: new Date().toISOString(),
    component: "benzwell.scheduler",
    level,
    event,
    ...(meta || {}),
  };
  if (level === "error") {
    console.error(JSON.stringify(payload));
  } else if (level === "warn") {
    console.warn(JSON.stringify(payload));
  } else {
    console.info(JSON.stringify(payload));
  }
}

export function isValidIanaTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function normalizeTimezone(tz?: string | null): string {
  const clean = (tz || "").trim();
  if (clean && isValidIanaTimezone(clean)) return clean;
  return "Asia/Kolkata";
}

export function normalizeScheduleTime(hhmm?: string | null): string {
  const match = (hhmm || "").trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return "08:00";
  const h = Math.min(23, Math.max(0, Number(match[1])));
  const m = Math.min(59, Math.max(0, Number(match[2])));
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function parseScheduleMinutes(hhmm: string): number {
  const norm = normalizeScheduleTime(hhmm);
  const [h, m] = norm.split(":").map(Number);
  return h * 60 + m;
}

export function getLocalDateAndMinutes(date: Date, timeZone: string): {
  localDate: string;
  hour: number;
  minute: number;
  minutesOfDay: number;
} {
  const tz = normalizeTimezone(timeZone);
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = fmt.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  const hour = Number(map.hour) % 24;
  const minute = Number(map.minute);
  const localDate = `${map.year}-${map.month}-${map.day}`;
  return {
    localDate,
    hour,
    minute,
    minutesOfDay: hour * 60 + minute,
  };
}

/**
 * Calculates the next UTC execution timestamp for `scheduledTime` in `timezone`,
 * respecting DST shifts and local calendar day changes cleanly.
 */
export function computeNextRunAtUtc(
  scheduledTime = "08:00",
  timezone = "Asia/Kolkata",
  now: Date = new Date()
): string {
  const tz = normalizeTimezone(timezone);
  const targetMinutes = parseScheduleMinutes(scheduledTime);
  const startMs = Math.ceil(now.getTime() / 60_000) * 60_000 + 60_000;

  for (let offsetMin = 0; offsetMin <= 48 * 60; offsetMin += 15) {
    const candidate = new Date(startMs + offsetMin * 60_000);
    const local = getLocalDateAndMinutes(candidate, tz);
    const diff = local.minutesOfDay - targetMinutes;
    if (Math.abs(diff) < 15) {
      const exact = new Date(candidate.getTime() - diff * 60_000);
      if (exact.getTime() > now.getTime()) {
        return exact.toISOString();
      }
    }
  }
  return new Date(now.getTime() + 24 * 60 * 60_000).toISOString();
}

export interface DueCheckResult {
  due: boolean;
  isRecovery: boolean;
  executionDate: string;
  reason: string;
}

/**
 * Evaluates whether a user schedule is due right now (exact minute OR missed today / yesterday catchup)
 * without ever double-scheduling on the same local calendar date.
 */
export function evaluateUserScheduleDue(params: {
  schedule: Pick<UserJobScheduleRecord, "enabled" | "scheduled_time" | "timezone" | "last_run_at" | "created_at">;
  now?: Date;
}): DueCheckResult {
  const now = params.now ?? new Date();
  const tz = normalizeTimezone(params.schedule.timezone);
  const localNow = getLocalDateAndMinutes(now, tz);

  if (!params.schedule.enabled) {
    return {
      due: false,
      isRecovery: false,
      executionDate: localNow.localDate,
      reason: "disabled",
    };
  }

  const schedMins = parseScheduleMinutes(params.schedule.scheduled_time);
  const lastRunLocalDate = params.schedule.last_run_at
    ? getLocalDateAndMinutes(new Date(params.schedule.last_run_at), tz).localDate
    : null;

  // Already ran today in the user's local calendar date
  if (lastRunLocalDate === localNow.localDate) {
    return {
      due: false,
      isRecovery: false,
      executionDate: localNow.localDate,
      reason: "already_completed_today",
    };
  }

  // Exact minute match OR missed earlier today in user's local timezone
  if (localNow.minutesOfDay >= schedMins) {
    const delayMins = localNow.minutesOfDay - schedMins;
    return {
      due: true,
      isRecovery: delayMins >= 2,
      executionDate: localNow.localDate,
      reason: delayMins >= 2 ? `missed_today_by_${delayMins}m` : "scheduled_minute_match",
    };
  }

  // Yesterday missed recovery check: if schedule existed before yesterday and never ran yesterday
  const yesterday = new Date(now.getTime() - 24 * 60 * 60_000);
  const yesterdayLocalDate = getLocalDateAndMinutes(yesterday, tz).localDate;
  const createdLocalDate = params.schedule.created_at
    ? getLocalDateAndMinutes(new Date(params.schedule.created_at), tz).localDate
    : localNow.localDate;

  if (
    createdLocalDate <= yesterdayLocalDate &&
    (!lastRunLocalDate || lastRunLocalDate < yesterdayLocalDate)
  ) {
    // Only recover yesterday if current local time is after midnight within recovery window
    return {
      due: true,
      isRecovery: true,
      executionDate: yesterdayLocalDate,
      reason: "missed_yesterday_recovery",
    };
  }

  return {
    due: false,
    isRecovery: false,
    executionDate: localNow.localDate,
    reason: "not_due_yet",
  };
}

export async function syncUserJobSchedule(
  admin: SupabaseClient,
  userId: string,
  prefs: {
    agent_active?: boolean;
    auto_search_enabled?: boolean;
    search_schedule_time?: string;
    preferred_timezone?: string;
  }
): Promise<UserJobScheduleRecord | null> {
  const enabled = Boolean(prefs.agent_active ?? true) && prefs.auto_search_enabled !== false;
  const scheduled_time = normalizeScheduleTime(prefs.search_schedule_time);
  const timezone = normalizeTimezone(prefs.preferred_timezone);
  const next_run_at = enabled ? computeNextRunAtUtc(scheduled_time, timezone) : null;

  const { data } = await admin
    .from("user_job_schedules")
    .upsert(
      {
        user_id: userId,
        enabled,
        scheduled_time,
        timezone,
        next_run_at,
      },
      { onConflict: "user_id" }
    )
    .select("*")
    .maybeSingle();

  await admin
    .from("job_preferences")
    .update({ next_run_at })
    .eq("user_id", userId);

  return (data as UserJobScheduleRecord | null) ?? null;
}

async function appendExecutionLog(
  admin: SupabaseClient,
  executionId: string,
  userId: string,
  eventType: string,
  message: string,
  metadata: Record<string, unknown> = {}
): Promise<void> {
  await admin
    .from("job_execution_logs")
    .insert({
      execution_id: executionId,
      user_id: userId,
      event_type: eventType,
      message,
      metadata,
    })
    .then(
      () => undefined,
      () => undefined
    );
}

export interface TriggerSweepResult {
  paused?: boolean;
  evaluatedUsers: number;
  dueUsers: number;
  queuedUsers: number;
  recoveredUsers: number;
  skippedDuplicateOrDone: number;
  errors: Array<{ userId: string; error: string }>;
}

/**
 * Central per-minute trigger called by QStash `/api/scheduler/trigger` (or manual admin sweep).
 * Quickly evaluates due users across all timezones, creates atomic `scheduled_job_runs` rows,
 * enqueues per-user tasks via QStash `/api/scheduler/execute`, and writes a heartbeat.
 */
export async function triggerDueScheduledUsers(params?: {
  admin?: SupabaseClient;
  now?: Date;
  appUrlOverride?: string;
  source?: string;
  forceUserIds?: string[];
  enqueueFn?: (args: {
    runId: string;
    userId: string;
    executionDate: string;
  }) => Promise<{ ok: boolean; messageId?: string; error?: string }>;
}): Promise<TriggerSweepResult> {
  const admin = params?.admin ?? getSupabaseAdminClient();
  if (!admin) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY not configured");
  }

  const now = params?.now ?? new Date();
  const source = params?.source || "qstash";
  const enqueueFn =
    params?.enqueueFn ??
    ((args) =>
      enqueueUserExecutionViaQStash({
        admin,
        runId: args.runId,
        userId: args.userId,
        executionDate: args.executionDate,
        appUrlOverride: params?.appUrlOverride,
      }));

  // Respect global/scheduler pause switches unless targeting explicit manual forceUserIds
  if (!params?.forceUserIds?.length) {
    const { data: settingsRows } = await admin
      .from("admin_settings")
      .select("setting_key, setting_value")
      .in("setting_key", ["global_automation", "daily_scheduler", "qstash_scheduler"]);

    let globalPaused = false;
    let schedulerDisabled = false;
    let qstashPaused = false;
    for (const row of settingsRows || []) {
      const val = (row.setting_value as Record<string, unknown> | undefined) || {};
      if (row.setting_key === "global_automation" && val.global_pause === true) {
        globalPaused = true;
      }
      if (row.setting_key === "daily_scheduler" && val.enabled === false) {
        schedulerDisabled = true;
      }
      if (row.setting_key === "qstash_scheduler" && val.paused === true) {
        qstashPaused = true;
      }
    }

    if (globalPaused || schedulerDisabled || qstashPaused) {
      await admin.from("scheduler_heartbeat").insert({
        last_triggered_at: now.toISOString(),
        status: "paused",
        processed_users: 0,
        queued_users: 0,
        recovered_users: 0,
        source,
      });
      return {
        paused: true,
        evaluatedUsers: 0,
        dueUsers: 0,
        queuedUsers: 0,
        recoveredUsers: 0,
        skippedDuplicateOrDone: 0,
        errors: [],
      };
    }
  }

  // Ensure every active job_preferences user has a synced user_job_schedules entry
  const [{ data: existingSchedules }, { data: activePrefs }, { data: profiles }] =
    await Promise.all([
      admin.from("user_job_schedules").select("*"),
      admin
        .from("job_preferences")
        .select("user_id, agent_active, auto_search_enabled, search_schedule_time, preferred_timezone, last_run_at"),
      admin
        .from("profiles")
        .select("id, account_status, automation_suspended, onboarding_completed"),
    ]);

  const scheduleMap = new Map<string, UserJobScheduleRecord>(
    (existingSchedules || []).map((s) => [s.user_id, s as UserJobScheduleRecord])
  );
  const profileMap = new Map((profiles || []).map((p) => [p.id, p]));

  for (const pref of activePrefs || []) {
    if (!scheduleMap.has(pref.user_id)) {
      const created = await syncUserJobSchedule(admin, pref.user_id, pref);
      if (created) scheduleMap.set(pref.user_id, created);
    }
  }

  const allSchedules = Array.from(scheduleMap.values());
  const targetSchedules = params?.forceUserIds?.length
    ? allSchedules.filter((s) => params.forceUserIds!.includes(s.user_id))
    : allSchedules.filter((s) => s.enabled);

  let dueUsers = 0;
  let queuedUsers = 0;
  let recoveredUsers = 0;
  let skippedDuplicateOrDone = 0;
  const errors: Array<{ userId: string; error: string }> = [];

  for (const sched of targetSchedules) {
    const prof = profileMap.get(sched.user_id);
    if (!prof || prof.account_status !== "active" || prof.automation_suspended) {
      continue;
    }

    const isForced = Boolean(params?.forceUserIds?.includes(sched.user_id));
    const dueEval = isForced
      ? {
          due: true,
          isRecovery: false,
          executionDate: getLocalDateAndMinutes(now, sched.timezone).localDate,
          reason: "manual_trigger",
        }
      : evaluateUserScheduleDue({ schedule: sched, now });

    if (!dueEval.due) continue;
    dueUsers++;
    if (dueEval.isRecovery) recoveredUsers++;

    const triggerSource = isForced
      ? "admin_manual"
      : dueEval.isRecovery
        ? "qstash_catchup"
        : "qstash_trigger";
    const idempotencyKey = isForced
      ? `manual-run:${sched.user_id}:${dueEval.executionDate}:${crypto.randomUUID().slice(0, 8)}`
      : `qstash-run:${sched.user_id}:${dueEval.executionDate}`;

    // Atomic unique constraint (user_id, execution_date) prevents same-day duplicates
    let insertedRun: ScheduledJobRunRecord | null = null;
    if (isForced) {
      // For explicit manual triggers on the same day, update/reuse today's row or insert fresh key
      const { data: existingToday } = await admin
        .from("scheduled_job_runs")
        .select("*")
        .eq("user_id", sched.user_id)
        .eq("execution_date", dueEval.executionDate)
        .maybeSingle();

      if (existingToday) {
        const { data: resetRow } = await admin
          .from("scheduled_job_runs")
          .update({
            status: "pending",
            trigger_source: "admin_manual",
            locked_by: null,
            locked_until: null,
            error_message: null,
          })
          .eq("id", existingToday.id)
          .select("*")
          .maybeSingle();
        insertedRun = (resetRow as ScheduledJobRunRecord | null) ?? null;
      }
    }

    if (!insertedRun) {
      const { data: newRun, error: insErr } = await admin
        .from("scheduled_job_runs")
        .insert({
          user_id: sched.user_id,
          execution_date: dueEval.executionDate,
          status: "pending",
          trigger_source: triggerSource,
          idempotency_key: idempotencyKey,
        })
        .select("*")
        .maybeSingle();

      if (insErr) {
        // Unique violation means this user was already scheduled/completed on this local date
        if (insErr.code === "23505" || insErr.message.toLowerCase().includes("duplicate")) {
          skippedDuplicateOrDone++;
          continue;
        }
        errors.push({ userId: sched.user_id, error: insErr.message });
        continue;
      }
      insertedRun = newRun as ScheduledJobRunRecord;
    }

    if (!insertedRun) continue;

    await appendExecutionLog(
      admin,
      insertedRun.id,
      sched.user_id,
      dueEval.isRecovery ? "schedule.recovery_queued" : "schedule.due_queued",
      `Queued daily execution for ${dueEval.executionDate} (${dueEval.reason})`,
      { timezone: sched.timezone, scheduledTime: sched.scheduled_time }
    );

    const enq = await enqueueFn({
      runId: insertedRun.id,
      userId: sched.user_id,
      executionDate: dueEval.executionDate,
    });

    if (!enq.ok) {
      errors.push({ userId: sched.user_id, error: enq.error || "Enqueue failed" });
      await admin
        .from("scheduled_job_runs")
        .update({ status: "failed", error_message: enq.error || "Enqueue failed" })
        .eq("id", insertedRun.id);
      await appendExecutionLog(
        admin,
        insertedRun.id,
        sched.user_id,
        "qstash.enqueue_failed",
        enq.error || "Failed to enqueue execution via QStash"
      );
      continue;
    }

    queuedUsers++;
    const nextUtc = computeNextRunAtUtc(sched.scheduled_time, sched.timezone, now);
    await Promise.all([
      admin
        .from("scheduled_job_runs")
        .update({ qstash_message_id: enq.messageId || null })
        .eq("id", insertedRun.id),
      admin
        .from("user_job_schedules")
        .update({ next_run_at: nextUtc })
        .eq("user_id", sched.user_id),
    ]);
  }

  await admin.from("scheduler_heartbeat").insert({
    last_triggered_at: now.toISOString(),
    status: errors.length > 0 && queuedUsers === 0 ? "error" : errors.length > 0 ? "partial" : "ok",
    processed_users: targetSchedules.length,
    queued_users: queuedUsers,
    recovered_users: recoveredUsers,
    source,
    error_message: errors.length > 0 ? errors.map((e) => `${e.userId}: ${e.error}`).slice(0, 3).join("; ") : null,
  });

  // Deliver due Interview Coach reminders automatically on the same QStash cadence
  try {
    const { processDueInterviewReminders } = await import("@/lib/interview/reminders");
    await processDueInterviewReminders({ admin, now });
  } catch (remErr) {
    logSchedulerEvent("warn", "interview_coach.reminder_sweep_failed", {
      error: remErr instanceof Error ? remErr.message : String(remErr),
    });
  }

  logSchedulerEvent("info", "scheduler.trigger_sweep_completed", {
    evaluatedUsers: targetSchedules.length,
    dueUsers,
    queuedUsers,
    recoveredUsers,
    skippedDuplicateOrDone,
    errorCount: errors.length,
  });

  return {
    evaluatedUsers: targetSchedules.length,
    dueUsers,
    queuedUsers,
    recoveredUsers,
    skippedDuplicateOrDone,
    errors,
  };
}

async function claimRunAtomically(
  admin: SupabaseClient,
  executionId: string,
  workerId: string
): Promise<ScheduledJobRunRecord | null> {
  const rpcRes = await admin.rpc("claim_scheduled_job_run", {
    p_run_id: executionId,
    p_worker_id: workerId,
    p_lease_seconds: 180,
  });

  if (!rpcRes.error && Array.isArray(rpcRes.data)) {
    return (rpcRes.data[0] as ScheduledJobRunRecord | undefined) || null;
  }

  const rpcMissing =
    rpcRes.error &&
    (rpcRes.error.code === "PGRST202" ||
      rpcRes.error.code === "42883" ||
      rpcRes.error.message.includes("claim_scheduled_job_run"));

  if (rpcRes.error && !rpcMissing) {
    throw new Error(`claim_scheduled_job_run failed: ${rpcRes.error.message}`);
  }

  // Conditional JS fallback for mocks / pre-migration environments
  const { data: existing } = await admin
    .from("scheduled_job_runs")
    .select("*")
    .eq("id", executionId)
    .maybeSingle();

  if (!existing) return null;
  if (existing.status === "completed") return null;
  if (
    existing.status === "running" &&
    existing.locked_until &&
    new Date(existing.locked_until).getTime() > Date.now()
  ) {
    return null;
  }

  const nowIso = new Date().toISOString();
  const leaseUntil = new Date(Date.now() + 180_000).toISOString();
  const { data: claimed } = await admin
    .from("scheduled_job_runs")
    .update({
      status: "running",
      locked_by: workerId,
      locked_until: leaseUntil,
      started_at: existing.started_at || nowIso,
      retry_count:
        existing.status === "failed" || existing.status === "running"
          ? Number(existing.retry_count || 0) + 1
          : Number(existing.retry_count || 0),
      error_message: null,
    })
    .eq("id", executionId)
    .eq("status", existing.status)
    .select("*")
    .maybeSingle();

  return (claimed as ScheduledJobRunRecord | null) ?? null;
}

/**
 * Executes a single user's scheduled daily job search, AI relevance matching,
 * permitted application processing, and Telegram daily report delivery.
 */
export async function executeScheduledJobRun(params: {
  admin?: SupabaseClient;
  executionId: string;
  userId?: string;
  workerId?: string;
  adaptersOverride?: JobSourceAdapter[];
  telegramFetchImpl?: typeof fetch;
}): Promise<{
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  executionId: string;
  jobsDiscovered?: number;
  relevantJobs?: number;
  applicationsSubmitted?: number;
  applicationsPrepared?: number;
  applicationsFailed?: number;
  telegramSent?: boolean;
}> {
  const admin = params.admin ?? getSupabaseAdminClient();
  if (!admin) throw new Error("SUPABASE_SERVICE_ROLE_KEY not configured");

  const workerId = params.workerId || `qstash-exec-${crypto.randomUUID().slice(0, 8)}`;
  const claimed = await claimRunAtomically(admin, params.executionId, workerId);

  if (!claimed) {
    return {
      ok: true,
      skipped: true,
      reason: "Execution already completed or locked by another worker.",
      executionId: params.executionId,
    };
  }

  const userId = params.userId || claimed.user_id;
  if (claimed.user_id !== userId) {
    await admin
      .from("scheduled_job_runs")
      .update({ status: "failed", error_message: "User ID mismatch on execution payload." })
      .eq("id", claimed.id);
    return {
      ok: false,
      skipped: true,
      reason: "User ID mismatch.",
      executionId: claimed.id,
    };
  }

  logSchedulerEvent("info", "scheduler.execution_started", {
    executionId: claimed.id,
    userId,
    executionDate: claimed.execution_date,
    retryCount: claimed.retry_count,
  });

  await appendExecutionLog(
    admin,
    claimed.id,
    userId,
    "execution.started",
    `Worker ${workerId} started daily job execution for ${claimed.execution_date}`
  );

  try {
    // 1. Validate profile, resume & preferences
    const readiness = await validateUserReadinessForDiscovery(admin, userId);
    if (!readiness.ready) {
      throw new Error(readiness.message || "User resume or preferences incomplete.");
    }

    const [{ data: globalRow }, { data: notifRow }, { data: scheduleRow }] = await Promise.all([
      admin.from("admin_settings").select("setting_value").eq("setting_key", "global_automation").maybeSingle(),
      admin.from("notification_preferences").select("telegram_daily_enabled").eq("user_id", userId).maybeSingle(),
      admin.from("user_job_schedules").select("*").eq("user_id", userId).maybeSingle(),
    ]);

    const globalCfg = (globalRow?.setting_value as Record<string, unknown> | undefined) || {};
    const prefs = readiness.preferences || {};

    // 2. Discover & evaluate jobs using existing engine
    await appendExecutionLog(admin, claimed.id, userId, "discovery.started", "Searching job sources & scoring against resume");
    const discovery = await runJobDiscoveryForUser(userId, {
      admin,
      adaptersOverride: params.adaptersOverride,
    });
    await appendExecutionLog(
      admin,
      claimed.id,
      userId,
      "discovery.completed",
      `Discovered ${discovery.discoveredCount} listings; ${discovery.relevantCount} qualifying (50%+), ${discovery.dreamMatchesCount} dream matches.`,
      { sourceErrors: discovery.sourceErrors }
    );

    // 3. Evaluate & submit / prepare eligible applications safely within daily limits
    let applicationsSubmitted = 0;
    let applicationsPrepared = 0;
    let applicationsFailed = 0;

    if (
      (prefs.auto_prepare_enabled !== false || prefs.auto_apply_enabled) &&
      globalCfg.resume_generation_enabled !== false
    ) {
      const dailyLimit = prefs.daily_application_limit ?? 10;
      const minScore = Math.max(50, prefs.min_match_score ?? 65);
      const { data: topMatches } = await admin
        .from("job_matches")
        .select("job_id, match_score")
        .eq("user_id", userId)
        .eq("eligible", true)
        .gte("match_score", minScore)
        .order("match_score", { ascending: false })
        .limit(Math.min(dailyLimit, 8));

      for (const m of topMatches || []) {
        try {
          const appRes = await processAutomatedApplicationForMatch({
            userId,
            jobId: m.job_id,
            dailyLimit,
            autoPrepareEnabled: prefs.auto_prepare_enabled !== false,
            autoApplyEnabled: Boolean(prefs.auto_apply_enabled),
            globallyAutoApplyEnabled: globalCfg.auto_apply_globally_enabled !== false,
          });
          if (appRes.submitted) applicationsSubmitted++;
          if (appRes.prepared) applicationsPrepared++;
          if (appRes.failed) applicationsFailed++;
        } catch (appErr) {
          applicationsFailed++;
          await appendExecutionLog(
            admin,
            claimed.id,
            userId,
            "application.error",
            appErr instanceof Error ? appErr.message : "Application processing failed"
          );
        }
      }
    }

    await appendExecutionLog(
      admin,
      claimed.id,
      userId,
      "applications.completed",
      `Submitted: ${applicationsSubmitted}, Prepared: ${applicationsPrepared}, Failed: ${applicationsFailed}`
    );

    // 4. Send Telegram Daily Report (deduplicated per day)
    let telegramSent = false;
    if (notifRow?.telegram_daily_enabled !== false) {
      const rep = await sendDailyReportToUser(userId, "daily", {
        admin,
        fetchImpl: params.telegramFetchImpl,
        context: {
          discoveredCount: discovery.discoveredCount,
          relevantCount: discovery.relevantCount,
          applicationsSubmitted,
          applicationsFailed,
          executionStatus: "Completed",
          searchDate: claimed.execution_date,
          sourceErrors: discovery.sourceErrors,
        },
      });
      telegramSent = rep.ok;
      await appendExecutionLog(
        admin,
        claimed.id,
        userId,
        rep.ok ? "telegram.sent" : "telegram.skipped_or_failed",
        rep.ok
          ? rep.skippedDuplicate
            ? "Telegram report already sent today (duplicate prevented)."
            : "Daily Telegram report sent successfully."
          : rep.error || "Telegram delivery unavailable or failed."
      );
    }

    // 5. Finalize execution record & user schedule timestamps
    const nowIso = new Date().toISOString();
    const nextRunAt = computeNextRunAtUtc(
      scheduleRow?.scheduled_time || prefs.search_schedule_time || "08:00",
      scheduleRow?.timezone || prefs.preferred_timezone || "Asia/Kolkata"
    );

    await Promise.all([
      admin
        .from("scheduled_job_runs")
        .update({
          status: "completed",
          completed_at: nowIso,
          locked_by: null,
          locked_until: null,
          jobs_discovered: discovery.discoveredCount,
          relevant_jobs: discovery.relevantCount,
          applications_submitted: applicationsSubmitted,
          applications_prepared: applicationsPrepared,
          applications_failed: applicationsFailed,
          telegram_report_sent: telegramSent,
          error_message: null,
        })
        .eq("id", claimed.id),
      admin
        .from("user_job_schedules")
        .update({ last_run_at: nowIso, next_run_at: nextRunAt })
        .eq("user_id", userId),
      admin
        .from("job_preferences")
        .update({ last_run_at: nowIso, next_run_at: nextRunAt })
        .eq("user_id", userId),
    ]);

    await appendExecutionLog(
      admin,
      claimed.id,
      userId,
      "execution.completed",
      "Daily scheduled job execution completed cleanly."
    );

    logSchedulerEvent("info", "scheduler.execution_completed", {
      executionId: claimed.id,
      userId,
      jobsDiscovered: discovery.discoveredCount,
      relevantJobs: discovery.relevantCount,
      applicationsSubmitted,
      telegramSent,
    });

    return {
      ok: true,
      executionId: claimed.id,
      jobsDiscovered: discovery.discoveredCount,
      relevantJobs: discovery.relevantCount,
      applicationsSubmitted,
      applicationsPrepared,
      applicationsFailed,
      telegramSent,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Scheduled execution error";
    logSchedulerEvent("error", "scheduler.execution_failed", {
      executionId: claimed.id,
      userId,
      error: msg,
      retryCount: claimed.retry_count,
    });

    await admin
      .from("scheduled_job_runs")
      .update({
        status: "failed",
        completed_at: new Date().toISOString(),
        locked_by: null,
        locked_until: null,
        error_message: msg,
      })
      .eq("id", claimed.id);

    await appendExecutionLog(admin, claimed.id, userId, "execution.failed", msg);

    // Send honest failure alert once retries are exhausted (or final failure)
    if ((claimed.retry_count || 0) >= 2) {
      await sendDailyReportToUser(userId, "error", {
        admin,
        fetchImpl: params.telegramFetchImpl,
        force: true,
        context: {
          failedCompletely: true,
          failureReason: msg,
          searchDate: claimed.execution_date,
        },
      }).catch(() => undefined);
    }

    throw err;
  }
}
