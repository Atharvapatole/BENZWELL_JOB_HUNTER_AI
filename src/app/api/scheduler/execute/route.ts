import { NextResponse } from "next/server";
import { verifyQStashRequestSignature } from "@/lib/scheduler/qstash";
import { executeScheduledJobRun, logSchedulerEvent } from "@/lib/scheduler/runner";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;

export async function POST(request: Request) {
  const admin = getSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "SUPABASE_SERVICE_ROLE_KEY not configured." },
      { status: 503 }
    );
  }

  const rawBody = await request.text();
  const sigCheck = await verifyQStashRequestSignature({
    request,
    rawBody,
    endpointPath: "/api/scheduler/execute",
    admin,
  });

  if (!sigCheck.ok) {
    logSchedulerEvent("warn", "qstash.execute_signature_rejected", {
      status: sigCheck.status,
      reason: sigCheck.reason,
    });
    return NextResponse.json({ error: sigCheck.reason }, { status: sigCheck.status });
  }

  let payload: { executionId?: string; userId?: string };
  try {
    payload = JSON.parse(rawBody || "{}") as { executionId?: string; userId?: string };
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const executionId = String(payload.executionId || "").trim();
  const userId = String(payload.userId || "").trim();
  if (!executionId) {
    return NextResponse.json({ error: "executionId is required" }, { status: 400 });
  }

  try {
    const result = await executeScheduledJobRun({
      admin,
      executionId,
      userId: userId || undefined,
    });
    return NextResponse.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Scheduled execution failed";
    logSchedulerEvent("error", "qstash.execute_failed", { executionId, userId, error: msg });
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
