import { NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/cron/auth";
import { checkAndRunMissedDailyCatchup, enqueueDailyDiscoveryTasks, processQueuedDiscoveryTasks } from "@/lib/jobs/scheduler";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { sendDailyReportToUser } from "@/lib/telegram/service";

export const maxDuration = 60;

export async function POST(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized cron trigger" }, { status: 401 });
  }

  const admin = getSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY not configured" }, { status: 503 });
  }

  const body = (await request.json().catch(() => ({}))) as { mode?: string };
  const mode = String(body.mode || "all");

  if (mode === "catchup") {
    const catchup = await checkAndRunMissedDailyCatchup({ admin });
    return NextResponse.json({ success: true, mode, catchup });
  }

  if (mode === "report") {
    const { data: activePrefs } = await admin
      .from("job_preferences")
      .select("user_id")
      .eq("agent_active", true);
    let sent = 0;
    for (const p of activePrefs || []) {
      const rep = await sendDailyReportToUser(p.user_id, "daily", { admin });
      if (rep.ok) sent++;
    }
    return NextResponse.json({ success: true, mode, reportsSent: sent });
  }

  const enqueueResult = await enqueueDailyDiscoveryTasks({
    admin,
    triggerSource: "worker_cron",
  });
  const processResult = await processQueuedDiscoveryTasks({
    admin,
    timeBudgetMs: 42_000,
    sendReports: true,
  });

  return NextResponse.json({
    success: true,
    mode,
    enqueueResult,
    processResult,
  });
}

export async function GET(request: Request) {
  return POST(request);
}
