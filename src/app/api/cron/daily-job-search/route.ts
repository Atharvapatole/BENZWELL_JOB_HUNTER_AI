import { NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/cron/auth";
import { getPublicEnv, getServerEnv } from "@/lib/env";
import { enqueueDailyDiscoveryTasks, processQueuedDiscoveryTasks } from "@/lib/jobs/scheduler";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;

async function handleDailyCron(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized cron trigger" }, { status: 401 });
  }

  const admin = getSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY not configured" }, { status: 503 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    triggerSource?: string;
    forceManual?: boolean;
  };

  const enqueueResult = await enqueueDailyDiscoveryTasks({
    admin,
    triggerSource: body.triggerSource || "vercel_cron",
    forceManual: Boolean(body.forceManual),
  });

  const processResult = await processQueuedDiscoveryTasks({
    admin,
    timeBudgetMs: 40_000,
    maxTasks: 20,
    sendReports: true,
  });

  // If more tasks remain queued when time budget is reached, trigger continuation worker
  if (processResult.timeBudgetReached) {
    const appUrl = getPublicEnv().NEXT_PUBLIC_APP_URL.replace(/\/$/, "");
    const secret = getServerEnv().CRON_SECRET || getServerEnv().WORKER_SHARED_SECRET;
    if (appUrl.startsWith("http") && secret) {
      void fetch(`${appUrl}/api/cron/process-tasks`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-cron-secret": secret,
        },
      }).catch(() => undefined);
    }
  }

  return NextResponse.json({
    success: true,
    enqueueResult,
    processResult,
  });
}

export async function GET(request: Request) {
  return handleDailyCron(request);
}

export async function POST(request: Request) {
  return handleDailyCron(request);
}
