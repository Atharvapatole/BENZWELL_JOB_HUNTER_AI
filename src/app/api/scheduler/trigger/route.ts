import { NextResponse } from "next/server";
import { resolvePublicAppUrl, verifyQStashRequestSignature } from "@/lib/scheduler/qstash";
import { logSchedulerEvent, triggerDueScheduledUsers } from "@/lib/scheduler/runner";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 30;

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
    endpointPath: "/api/scheduler/trigger",
    admin,
  });

  if (!sigCheck.ok) {
    logSchedulerEvent("warn", "qstash.trigger_signature_rejected", {
      status: sigCheck.status,
      reason: sigCheck.reason,
    });
    return NextResponse.json({ error: sigCheck.reason }, { status: sigCheck.status });
  }

  logSchedulerEvent("info", "qstash.trigger_verified", {
    messageId: sigCheck.messageId,
  });

  try {
    const reqProto = request.headers.get("x-forwarded-proto") || "https";
    const reqHost = request.headers.get("x-forwarded-host") || request.headers.get("host");
    const appUrlOverride = resolvePublicAppUrl(reqHost ? `${reqProto}://${reqHost}` : null);

    const result = await triggerDueScheduledUsers({
      admin,
      source: "qstash",
      appUrlOverride,
    });

    return NextResponse.json({
      ok: true,
      messageId: sigCheck.messageId,
      ...result,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Scheduler trigger failed";
    logSchedulerEvent("error", "qstash.trigger_error", { error: msg });
    await admin
      .from("scheduler_heartbeat")
      .insert({
        last_triggered_at: new Date().toISOString(),
        status: "error",
        processed_users: 0,
        queued_users: 0,
        recovered_users: 0,
        source: "qstash",
        error_message: msg,
      })
      .then(
        () => undefined,
        () => undefined
      );

    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
