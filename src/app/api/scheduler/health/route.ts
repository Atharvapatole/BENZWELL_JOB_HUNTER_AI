import { NextResponse } from "next/server";
import { requireSuperadmin } from "@/lib/auth/admin-guard";
import { getQStashLiveStatus } from "@/lib/scheduler/qstash";

export async function GET(request: Request) {
  const guard = await requireSuperadmin();
  if (!guard.ok) return guard.response;
  const { admin } = guard;

  const { searchParams } = new URL(request.url);
  const filterUserId = (searchParams.get("userId") || "").trim();
  const filterExecutionId = (searchParams.get("executionId") || "").trim();

  const todayUtcDate = new Date().toISOString().slice(0, 10);

  let logsQuery = admin
    .from("job_execution_logs")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(50);
  if (filterUserId) logsQuery = logsQuery.eq("user_id", filterUserId);
  if (filterExecutionId) logsQuery = logsQuery.eq("execution_id", filterExecutionId);

  let runsQuery = admin
    .from("scheduled_job_runs")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(60);
  if (filterUserId) runsQuery = runsQuery.eq("user_id", filterUserId);

  const [
    qstashStatus,
    { data: heartbeats, error: sbErr },
    { data: schedules },
    { data: profiles },
    { data: runs },
    { data: logs },
  ] = await Promise.all([
    getQStashLiveStatus(admin),
    admin.from("scheduler_heartbeat").select("*").order("last_triggered_at", { ascending: false }).limit(15),
    admin.from("user_job_schedules").select("*"),
    admin.from("profiles").select("id, full_name, email, account_status, automation_suspended"),
    runsQuery,
    logsQuery,
  ]);

  const profileMap = new Map((profiles || []).map((p) => [p.id, p]));
  const latestRunByUser = new Map<string, (typeof runs extends Array<infer T> | null ? T : never)>();
  for (const r of runs || []) {
    if (!latestRunByUser.has(r.user_id)) {
      latestRunByUser.set(r.user_id, r);
    }
  }

  const todayRuns = (runs || []).filter((r) => String(r.execution_date) >= todayUtcDate);

  const executionStats = {
    totalToday: todayRuns.length,
    completed: todayRuns.filter((r) => r.status === "completed").length,
    failed: todayRuns.filter((r) => r.status === "failed").length,
    pending: todayRuns.filter((r) => r.status === "pending").length,
    running: todayRuns.filter((r) => r.status === "running").length,
    totalJobsDiscoveredToday: todayRuns.reduce((s, r) => s + Number(r.jobs_discovered || 0), 0),
    totalAppsSubmittedToday: todayRuns.reduce((s, r) => s + Number(r.applications_submitted || 0), 0),
  };

  const userSchedules = (schedules || []).map((s) => {
    const prof = profileMap.get(s.user_id);
    const latestRun = latestRunByUser.get(s.user_id);
    return {
      ...s,
      user_name: prof?.full_name || "Unknown User",
      user_email: prof?.email || "",
      automation_suspended: Boolean(prof?.automation_suspended),
      account_status: prof?.account_status || "active",
      latest_run_id: latestRun?.id || null,
      latest_status: latestRun?.status || "idle",
      latest_execution_date: latestRun?.execution_date || null,
      latest_error: latestRun?.error_message || null,
    };
  });

  const enrichedRuns = (runs || []).map((r) => {
    const prof = profileMap.get(r.user_id);
    return {
      ...r,
      user_name: prof?.full_name || "Unknown User",
      user_email: prof?.email || "",
    };
  });

  return NextResponse.json({
    systemHealth: {
      supabaseConnected: !sbErr,
      supabaseError: sbErr?.message || null,
      qstash: qstashStatus,
      lastHeartbeat: heartbeats?.[0] || null,
      recentHeartbeats: heartbeats || [],
      recentFailures: (runs || []).filter((r) => r.status === "failed").slice(0, 10),
    },
    executionStats,
    userSchedules,
    runs: enrichedRuns,
    logs: logs || [],
  });
}
