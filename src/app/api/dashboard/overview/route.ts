import { NextResponse } from "next/server";
import {
  DEFAULT_SCHEDULER_CONFIG,
  loadSchedulerConfig,
} from "@/lib/jobs/scheduler";
import { computeNextRunAtUtc, normalizeScheduleTime, normalizeTimezone } from "@/lib/scheduler/runner";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureUserProfileExists } from "@/lib/supabase/profile";

export async function GET() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await ensureUserProfileExists(user, supabase);

  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const startIso = startOfDay.toISOString();

  const [
    { data: profile },
    { data: preferences },
    { data: resumes },
    { data: matches },
    { data: applications },
    { data: telegram },
    { data: tasks },
    { data: usage },
    userScheduleRes,
    scheduledRunsRes,
  ] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", user.id).single(),
    supabase.from("job_preferences").select("*").eq("user_id", user.id).single(),
    supabase.from("resumes").select("id, file_name, created_at, structured_resume, is_primary").eq("user_id", user.id).order("created_at", { ascending: false }),
    supabase.from("job_matches").select("*, job:jobs(*)").eq("user_id", user.id).order("match_score", { ascending: false }).limit(100),
    supabase.from("applications").select("*, job:jobs(title, company, location, application_url)").eq("user_id", user.id).order("updated_at", { ascending: false }),
    supabase.from("telegram_connections").select("*").eq("user_id", user.id).maybeSingle(),
    supabase.from("ai_tasks").select("*").eq("user_id", user.id).order("created_at", { ascending: false }).limit(15),
    supabase.from("ai_usage").select("*").eq("user_id", user.id).order("created_at", { ascending: false }).limit(100),
    supabase.from("user_job_schedules").select("*").eq("user_id", user.id).maybeSingle(),
    supabase.from("scheduled_job_runs").select("*").eq("user_id", user.id).order("created_at", { ascending: false }).limit(10),
  ]);

  const userSchedule = userScheduleRes.error ? null : userScheduleRes.data;
  const scheduledRuns = scheduledRunsRes.error ? [] : scheduledRunsRes.data || [];

  const allMatches = matches || [];
  const qualifyingMatches = allMatches.filter(
    (m) => (m as { eligible?: boolean }).eligible !== false && m.match_score >= 50
  );
  const allApps = applications || [];

  const admin = getSupabaseAdminClient();
  const sched = admin
    ? await loadSchedulerConfig(admin)
    : { scheduler: DEFAULT_SCHEDULER_CONFIG, globalPaused: false, globalCfg: {} };

  const schedulerTime = normalizeScheduleTime(
    userSchedule?.scheduled_time || preferences?.search_schedule_time || sched.scheduler.time || "08:00"
  );
  const schedulerTz = normalizeTimezone(
    userSchedule?.timezone || preferences?.preferred_timezone || sched.scheduler.timezone || "Asia/Kolkata"
  );
  const userAutomationEnabled = Boolean(
    (userSchedule?.enabled ?? (preferences?.agent_active && preferences?.auto_search_enabled !== false)) &&
      sched.scheduler.enabled &&
      !sched.globalPaused &&
      !profile?.automation_suspended
  );
  const nextScheduledRunAt = userAutomationEnabled
    ? computeNextRunAtUtc(schedulerTime, schedulerTz)
    : userSchedule?.next_run_at || preferences?.next_run_at || computeNextRunAtUtc(schedulerTime, schedulerTz);

  const latestScheduledRun = scheduledRuns[0] || null;
  let scheduleStatus: "Scheduled" | "Running" | "Completed" | "Failed" | "Paused" = "Scheduled";
  if (!userAutomationEnabled) {
    scheduleStatus = "Paused";
  } else if (latestScheduledRun?.status === "running") {
    scheduleStatus = "Running";
  } else if (latestScheduledRun?.status === "failed") {
    scheduleStatus = "Failed";
  } else if (latestScheduledRun?.status === "completed") {
    scheduleStatus = "Completed";
  }

  const stats = {
    jobsDiscoveredToday: qualifyingMatches.filter((m) => m.created_at >= startIso).length,
    totalMatchedJobs: qualifyingMatches.length,
    highMatchJobs: qualifyingMatches.filter((m) => m.match_score >= 80).length,
    dreamCompanyJobs: qualifyingMatches.filter((m) => m.is_dream_company).length,
    applicationsToday: allApps.filter((a) => a.application_status === "Applied" && (a.submitted_at || "") >= startIso).length,
    totalApplications: allApps.length,
    appliedCount: allApps.filter((a) => a.application_status === "Applied").length,
    pendingApproval: allApps.filter((a) => a.application_status === "Awaiting Approval").length,
    interviewsCount: allApps.filter((a) => a.application_status === "Interview").length,
    manualRequiredCount: allApps.filter((a) => a.application_status === "Manual Action Required").length,
  };

  // Build 7-day activity chart series from real database timestamps
  const chartSeries: Array<{ day: string; discovered: number; applied: number }> = [];
  for (let offset = 6; offset >= 0; offset--) {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - offset);
    const dayKey = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    chartSeries.push({
      day: label,
      discovered: qualifyingMatches.filter((m) => m.created_at.slice(0, 10) === dayKey).length,
      applied: allApps.filter((a) => (a.submitted_at || a.created_at).slice(0, 10) === dayKey && a.application_status === "Applied").length,
    });
  }

  return NextResponse.json({
    profile,
    preferences,
    resumes: resumes || [],
    topMatches: qualifyingMatches.slice(0, 8),
    recentApplications: allApps.slice(0, 10),
    telegram,
    tasks: tasks || [],
    usage: usage || [],
    stats,
    chartSeries,
    schedulerInfo: {
      enabled: userAutomationEnabled,
      time: schedulerTime,
      timezone: schedulerTz,
      nextScheduledRunAt,
      lastRunAt: userSchedule?.last_run_at || preferences?.last_run_at || null,
      status: scheduleStatus,
    },
    userSchedule,
    scheduledRuns,
  });
}
