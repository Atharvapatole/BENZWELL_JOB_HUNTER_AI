import { NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/cron/auth";
import { checkAndRunMissedDailyCatchup } from "@/lib/jobs/scheduler";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { sendDailyReportToUser } from "@/lib/telegram/service";

export const maxDuration = 60;

async function handleCatchupAndRetries(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized cron trigger" }, { status: 401 });
  }

  const admin = getSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY not configured" }, { status: 503 });
  }

  const catchup = await checkAndRunMissedDailyCatchup({ admin });

  // Retry failed daily Telegram reports from today for users with active verified connections
  const todayStart = new Date();
  todayStart.setUTCHours(0, 0, 0, 0);
  const { data: failedReports } = await admin
    .from("telegram_reports")
    .select("user_id")
    .eq("report_type", "daily")
    .eq("delivery_status", "failed")
    .gte("created_at", todayStart.toISOString())
    .limit(20);

  const uniqueFailedUsers = Array.from(new Set((failedReports || []).map((r) => r.user_id)));
  let telegramRetriesSucceeded = 0;
  for (const uid of uniqueFailedUsers) {
    const res = await sendDailyReportToUser(uid, "daily", { admin });
    if (res.ok && !res.skippedDuplicate) telegramRetriesSucceeded++;
  }

  return NextResponse.json({
    success: true,
    catchup,
    telegramRetriesAttempted: uniqueFailedUsers.length,
    telegramRetriesSucceeded,
  });
}

export async function GET(request: Request) {
  return handleCatchupAndRetries(request);
}

export async function POST(request: Request) {
  return handleCatchupAndRetries(request);
}
