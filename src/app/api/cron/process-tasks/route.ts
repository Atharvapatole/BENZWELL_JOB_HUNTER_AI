import { NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/cron/auth";
import { processQueuedDiscoveryTasks } from "@/lib/jobs/scheduler";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;

async function handleProcessTasks(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized worker call" }, { status: 401 });
  }

  const admin = getSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY not configured" }, { status: 503 });
  }

  const result = await processQueuedDiscoveryTasks({
    admin,
    timeBudgetMs: 42_000,
    maxTasks: 25,
    sendReports: true,
  });

  return NextResponse.json({ success: true, result });
}

export async function POST(request: Request) {
  return handleProcessTasks(request);
}

export async function GET(request: Request) {
  return handleProcessTasks(request);
}
