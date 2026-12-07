import { NextResponse } from "next/server";
import { requireSuperadmin } from "@/lib/auth/admin-guard";
import { isAuthorizedCronRequest } from "@/lib/cron/auth";
import {
  registerCentralQStashSchedule,
  resolvePublicAppUrl,
  setCentralSchedulePausedState,
} from "@/lib/scheduler/qstash";
import { logSchedulerEvent } from "@/lib/scheduler/runner";
import { getSupabaseAdminClient, writeAuditLog } from "@/lib/supabase/admin";

export async function POST(request: Request) {
  const hasCronAuth = isAuthorizedCronRequest(request);
  let admin = getSupabaseAdminClient();
  let actorId: string | null = null;

  if (!hasCronAuth) {
    const guard = await requireSuperadmin();
    if (!guard.ok) return guard.response;
    admin = guard.admin;
    actorId = guard.userId;
  }

  if (!admin) {
    return NextResponse.json(
      { error: "SUPABASE_SERVICE_ROLE_KEY is required." },
      { status: 503 }
    );
  }

  const body = (await request.json().catch(() => ({}))) as {
    action?: "register" | "pause" | "resume";
    cron?: string;
    appUrl?: string;
  };
  const action = body.action || "register";

  if (action === "pause" || action === "resume") {
    const paused = action === "pause";
    const res = await setCentralSchedulePausedState({ admin, paused });
    if (!res.ok) {
      return NextResponse.json({ error: res.error }, { status: 400 });
    }
    logSchedulerEvent("info", `qstash.schedule_${action}`, { actorId });
    await writeAuditLog({
      userId: actorId,
      actorId,
      action: `scheduler.qstash_${action}`,
    });
    return NextResponse.json({ success: true, paused });
  }

  const reqProto = request.headers.get("x-forwarded-proto") || "https";
  const reqHost = request.headers.get("x-forwarded-host") || request.headers.get("host");
  const requestOrigin = reqHost ? `${reqProto}://${reqHost}` : null;
  const appUrlOverride = body.appUrl || resolvePublicAppUrl(requestOrigin);

  const reg = await registerCentralQStashSchedule({
    admin,
    appUrlOverride,
    cron: body.cron,
  });

  if (!reg.ok) {
    logSchedulerEvent("error", "qstash.schedule_register_failed", { error: reg.error });
    return NextResponse.json({ error: reg.error }, { status: 400 });
  }

  logSchedulerEvent("info", "qstash.schedule_registered", {
    scheduleId: reg.scheduleId,
    destination: reg.destination,
    cron: reg.cron,
  });

  await writeAuditLog({
    userId: actorId,
    actorId,
    action: "scheduler.qstash_registered",
    metadata: {
      scheduleId: reg.scheduleId,
      destination: reg.destination,
      cron: reg.cron,
    },
  });

  return NextResponse.json({
    success: true,
    scheduleId: reg.scheduleId,
    destination: reg.destination,
    cron: reg.cron,
  });
}
