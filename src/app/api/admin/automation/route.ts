import { NextResponse } from "next/server";
import { requireSuperadmin } from "@/lib/auth/admin-guard";
import { DEFAULT_MATCHING_WEIGHTS } from "@/lib/jobs/matcher";
import {
  checkAndRunMissedDailyCatchup,
  enqueueDailyDiscoveryTasks,
  getNextScheduledExecution,
  getZonedDateKey,
  loadSchedulerConfig,
  processQueuedDiscoveryTasks,
} from "@/lib/jobs/scheduler";
import {
  executeScheduledJobRun,
  syncUserJobSchedule,
  triggerDueScheduledUsers,
} from "@/lib/scheduler/runner";
import { writeAuditLog } from "@/lib/supabase/admin";
import { sendDailyReportToUser } from "@/lib/telegram/service";

export const maxDuration = 60;

export async function GET(request: Request) {
  const guard = await requireSuperadmin();
  if (!guard.ok) return guard.response;
  const { admin } = guard;

  const { searchParams } = new URL(request.url);
  const filterUserId = (searchParams.get("userId") || "").trim();

  const { scheduler, globalPaused } = await loadSchedulerConfig(admin);
  const todayDate = getZonedDateKey(new Date(), scheduler.timezone);
  const todayStart = new Date();
  todayStart.setUTCHours(0, 0, 0, 0);
  const todayStartIso = todayStart.toISOString();

  let tasksQuery = admin
    .from("job_discovery_tasks")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(40);
  if (filterUserId) {
    tasksQuery = tasksQuery.eq("user_id", filterUserId);
  }

  const [
    { data: runs },
    { data: tasks },
    { data: todayTasks },
    { data: activePrefs },
    { data: profiles },
    { data: todayMatches },
    { data: todayReports },
    { data: lastSentReport },
    { data: weightsRow },
    { data: jobSources },
  ] = await Promise.all([
    admin.from("scheduler_runs").select("*").order("created_at", { ascending: false }).limit(20),
    tasksQuery,
    admin.from("job_discovery_tasks").select("*").eq("schedule_date", todayDate),
    admin.from("job_preferences").select("user_id, agent_active, auto_search_enabled").eq("agent_active", true),
    admin.from("profiles").select("id, full_name, email, account_status, automation_suspended, onboarding_completed"),
    admin.from("job_matches").select("match_score, eligible, created_at").gte("created_at", todayStartIso),
    admin.from("telegram_reports").select("*").gte("created_at", todayStartIso).order("created_at", { ascending: false }),
    admin.from("telegram_reports").select("sent_at").eq("delivery_status", "sent").order("sent_at", { ascending: false }).limit(1),
    admin.from("admin_settings").select("setting_value").eq("setting_key", "matching_weights").maybeSingle(),
    admin.from("job_source_configs").select("*").order("source_key", { ascending: true }),
  ]);

  const profileMap = new Map((profiles || []).map((p) => [p.id, p]));
  const eligibleUsers = (activePrefs || []).filter((pref) => {
    if (pref.auto_search_enabled === false) return false;
    const prof = profileMap.get(pref.user_id);
    return prof && prof.account_status === "active" && !prof.automation_suspended && prof.onboarding_completed;
  });

  const tList = todayTasks || [];
  const allRuns = runs || [];
  const lastRun = allRuns[0] || null;
  const lastSuccessfulRun =
    allRuns.find((r) => r.status === "completed" || r.status === "partial") || null;

  const repList = todayReports || [];
  const mList = todayMatches || [];
  const relevantToday = mList.filter(
    (m) => (m as { eligible?: boolean }).eligible !== false && m.match_score >= 50
  ).length;

  const enrichedTasks = (tasks || []).map((t) => {
    const prof = profileMap.get(t.user_id);
    return {
      ...t,
      user_name: prof?.full_name || "Unknown User",
      user_email: prof?.email || "",
    };
  });

  return NextResponse.json({
    scheduler: {
      ...scheduler,
      globalPaused,
      nextScheduledRunAt: getNextScheduledExecution(scheduler.time, scheduler.timezone),
      lastRun,
      lastSuccessfulRun,
      lastError: allRuns.find((r) => r.error_message)?.error_message || null,
      recentRuns: allRuns,
    },
    discovery: {
      totalEligibleUsers: eligibleUsers.length,
      usersProcessedToday: new Set(
        tList.filter((t) => t.status === "completed").map((t) => t.user_id)
      ).size,
      tasksPending: tList.filter((t) => t.status === "pending").length,
      tasksProcessing: tList.filter((t) => t.status === "processing").length,
      tasksRetryScheduled: tList.filter((t) => t.status === "retry_scheduled").length,
      tasksCompleted: tList.filter((t) => t.status === "completed").length,
      tasksFailed: tList.filter((t) => t.status === "failed").length,
      needsSetup: tList.filter((t) => t.status === "needs_setup").length,
      jobsDiscoveredToday: mList.length,
      relevantJobsToday: relevantToday,
    },
    reports: {
      generatedToday: repList.length,
      sentToday: repList.filter((r) => r.delivery_status === "sent").length,
      pendingToday: repList.filter(
        (r) => r.delivery_status === "pending" || r.delivery_status === "unavailable"
      ).length,
      failedToday: repList.filter((r) => r.delivery_status === "failed").length,
      lastSuccessfulDelivery: lastSentReport?.[0]?.sent_at || null,
      failedDeliveries: repList
        .filter((r) => r.delivery_status === "failed")
        .slice(0, 15)
        .map((r) => ({
          id: r.id,
          user_id: r.user_id,
          user_email: profileMap.get(r.user_id)?.email || "",
          error_message: r.error_message,
          created_at: r.created_at,
        })),
    },
    matchingWeights: weightsRow?.setting_value || DEFAULT_MATCHING_WEIGHTS,
    tasks: enrichedTasks,
    jobSources: jobSources || [],
    usersList: (profiles || []).map((p) => ({
      id: p.id,
      full_name: p.full_name,
      email: p.email,
    })),
  });
}

export async function POST(request: Request) {
  const guard = await requireSuperadmin();
  if (!guard.ok) return guard.response;
  const { admin, userId } = guard;

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action || "");

  if (action === "run_qstash_sweep") {
    const targetUid = typeof body.userId === "string" && body.userId ? body.userId : null;
    const sweep = await triggerDueScheduledUsers({
      admin,
      source: "admin_manual",
      forceUserIds: targetUid ? [targetUid] : undefined,
    });
    await writeAuditLog({
      userId,
      actorId: userId,
      action: "admin.qstash_manual_sweep",
      metadata: { targetUid, sweep },
    });
    return NextResponse.json({ success: true, sweep });
  }

  if (action === "retry_scheduled_run") {
    const executionId = String(body.executionId || "").trim();
    if (!executionId) {
      return NextResponse.json({ error: "executionId is required" }, { status: 400 });
    }
    try {
      const execRes = await executeScheduledJobRun({
        admin,
        executionId,
      });
      await writeAuditLog({
        userId,
        actorId: userId,
        action: "admin.scheduled_run_retried",
        resourceId: executionId,
        metadata: execRes,
      });
      return NextResponse.json({ success: true, execRes });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : "Retry failed" },
        { status: 500 }
      );
    }
  }

  if (action === "toggle_user_schedule") {
    const targetUid = String(body.userId || "").trim();
    const enabled = Boolean(body.enabled);
    if (!targetUid) {
      return NextResponse.json({ error: "userId is required" }, { status: 400 });
    }
    const { data: prefRow } = await admin
      .from("job_preferences")
      .select("search_schedule_time, preferred_timezone")
      .eq("user_id", targetUid)
      .maybeSingle();

    await admin
      .from("job_preferences")
      .update({ agent_active: enabled })
      .eq("user_id", targetUid);

    await syncUserJobSchedule(admin, targetUid, {
      agent_active: enabled,
      auto_search_enabled: true,
      search_schedule_time: prefRow?.search_schedule_time || "08:00",
      preferred_timezone: prefRow?.preferred_timezone || "Asia/Kolkata",
    });

    await writeAuditLog({
      userId: targetUid,
      actorId: userId,
      action: enabled ? "admin.user_schedule_resumed" : "admin.user_schedule_paused",
    });

    return NextResponse.json({ success: true, userId: targetUid, enabled });
  }

  if (action === "run_daily") {
    const enqueueResult = await enqueueDailyDiscoveryTasks({
      admin,
      triggerSource: "admin_manual",
      forceManual: true,
    });
    const processResult = await processQueuedDiscoveryTasks({
      admin,
      timeBudgetMs: 42_000,
      maxTasks: 25,
      sendReports: true,
    });
    await writeAuditLog({
      userId,
      actorId: userId,
      action: "admin.daily_discovery_triggered",
      metadata: { enqueueResult, processResult },
    });
    return NextResponse.json({ success: true, enqueueResult, processResult });
  }

  if (action === "run_catchup") {
    const catchup = await checkAndRunMissedDailyCatchup({ admin });
    await writeAuditLog({
      userId,
      actorId: userId,
      action: "admin.daily_catchup_checked",
      metadata: { catchup },
    });
    return NextResponse.json({ success: true, catchup });
  }

  if (action === "retry_failed_tasks") {
    const { data: failedRows } = await admin
      .from("job_discovery_tasks")
      .select("id")
      .in("status", ["failed", "retry_scheduled"])
      .limit(30);

    const ids = (failedRows || []).map((r) => r.id);
    if (ids.length > 0) {
      await admin
        .from("job_discovery_tasks")
        .update({
          status: "pending",
          retry_count: 0,
          next_retry_at: null,
          error_message: null,
          progress_step: "queued",
          progress_message: "Re-queued by Superadmin",
          progress_percent: 0,
        })
        .in("id", ids);
    }

    const processResult = await processQueuedDiscoveryTasks({
      admin,
      timeBudgetMs: 42_000,
      maxTasks: 25,
      sendReports: true,
    });

    await writeAuditLog({
      userId,
      actorId: userId,
      action: "admin.failed_tasks_retried",
      metadata: { retriedCount: ids.length, processResult },
    });
    return NextResponse.json({ success: true, resetCount: ids.length, processResult });
  }

  if (action === "retry_failed_reports") {
    const todayStart = new Date();
    todayStart.setUTCHours(0, 0, 0, 0);
    const { data: failedReports } = await admin
      .from("telegram_reports")
      .select("user_id")
      .eq("report_type", "daily")
      .eq("delivery_status", "failed")
      .gte("created_at", todayStart.toISOString())
      .limit(25);

    const uniqueUsers = Array.from(new Set((failedReports || []).map((r) => r.user_id)));
    let succeeded = 0;
    for (const uid of uniqueUsers) {
      const res = await sendDailyReportToUser(uid, "daily", { admin });
      if (res.ok && !res.skippedDuplicate) succeeded++;
    }

    await writeAuditLog({
      userId,
      actorId: userId,
      action: "admin.failed_reports_retried",
      metadata: { attempted: uniqueUsers.length, succeeded },
    });
    return NextResponse.json({
      success: true,
      attempted: uniqueUsers.length,
      succeeded,
    });
  }

  if (action === "toggle_pause" || action === "save_schedule") {
    const { scheduler } = await loadSchedulerConfig(admin);
    const nextCfg = {
      enabled:
        typeof body.enabled === "boolean" ? body.enabled : scheduler.enabled,
      time: typeof body.time === "string" && body.time ? body.time : scheduler.time,
      timezone:
        typeof body.timezone === "string" && body.timezone
          ? body.timezone
          : scheduler.timezone,
      catchup_enabled:
        typeof body.catchup_enabled === "boolean"
          ? body.catchup_enabled
          : scheduler.catchup_enabled,
      cron_schedule_utc: scheduler.cron_schedule_utc,
    };

    const { error } = await admin.from("admin_settings").upsert(
      {
        setting_key: "daily_scheduler",
        setting_value: nextCfg,
        is_secret: false,
        updated_by: userId,
      },
      { onConflict: "setting_key" }
    );
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });

    await writeAuditLog({
      userId,
      actorId: userId,
      action: "admin.daily_scheduler_updated",
      metadata: nextCfg,
    });
    return NextResponse.json({ success: true, scheduler: nextCfg });
  }

  if (action === "save_weights") {
    const raw = (body.weights as Record<string, unknown> | undefined) || {};
    const nextWeights = {
      skills: Math.max(0, Number(raw.skills ?? DEFAULT_MATCHING_WEIGHTS.skills)),
      title: Math.max(0, Number(raw.title ?? DEFAULT_MATCHING_WEIGHTS.title)),
      experience: Math.max(0, Number(raw.experience ?? DEFAULT_MATCHING_WEIGHTS.experience)),
      description: Math.max(0, Number(raw.description ?? DEFAULT_MATCHING_WEIGHTS.description)),
      location: Math.max(0, Number(raw.location ?? DEFAULT_MATCHING_WEIGHTS.location)),
      education: Math.max(0, Number(raw.education ?? DEFAULT_MATCHING_WEIGHTS.education)),
      salary_employment: Math.max(
        0,
        Number(raw.salary_employment ?? DEFAULT_MATCHING_WEIGHTS.salary_employment)
      ),
    };

    const { error } = await admin.from("admin_settings").upsert(
      {
        setting_key: "matching_weights",
        setting_value: nextWeights,
        is_secret: false,
        updated_by: userId,
      },
      { onConflict: "setting_key" }
    );
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });

    await writeAuditLog({
      userId,
      actorId: userId,
      action: "admin.matching_weights_updated",
      metadata: nextWeights,
    });
    return NextResponse.json({ success: true, weights: nextWeights });
  }

  return NextResponse.json({ error: "Unknown automation admin action" }, { status: 400 });
}
