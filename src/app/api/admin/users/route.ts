import { NextResponse } from "next/server";
import { requireSuperadmin } from "@/lib/auth/admin-guard";
import { writeAuditLog } from "@/lib/supabase/admin";

export async function GET() {
  const guard = await requireSuperadmin();
  if (!guard.ok) return guard.response;
  const { admin } = guard;

  const [{ data: profiles }, { data: resumes }, { data: telegrams }, { data: prefs }, { data: apps }] =
    await Promise.all([
      admin.from("profiles").select("id, full_name, email, mobile, role, account_status, automation_suspended, onboarding_completed, last_active_at, created_at").order("created_at", { ascending: false }),
      admin.from("resumes").select("user_id, id"),
      admin.from("telegram_connections").select("user_id, connected, telegram_username"),
      admin.from("job_preferences").select("user_id, agent_active, daily_application_limit"),
      admin.from("applications").select("user_id, id"),
    ]);

  const resumeSet = new Set((resumes || []).map((r) => r.user_id));
  const tgMap = new Map((telegrams || []).map((t) => [t.user_id, t]));
  const prefMap = new Map((prefs || []).map((p) => [p.user_id, p]));
  const appCounts = new Map<string, number>();
  for (const a of apps || []) {
    appCounts.set(a.user_id, (appCounts.get(a.user_id) || 0) + 1);
  }

  const users = (profiles || []).map((p) => ({
    ...p,
    has_resume: resumeSet.has(p.id),
    telegram_connected: Boolean(tgMap.get(p.id)?.connected),
    telegram_username: tgMap.get(p.id)?.telegram_username || null,
    agent_active: Boolean(prefMap.get(p.id)?.agent_active),
    daily_application_limit: prefMap.get(p.id)?.daily_application_limit ?? 10,
    total_applications: appCounts.get(p.id) ?? 0,
  }));

  return NextResponse.json({ users });
}

export async function PATCH(request: Request) {
  const guard = await requireSuperadmin();
  if (!guard.ok) return guard.response;
  const { admin, userId } = guard;

  const body = await request.json();
  const targetUserId = String(body.userId || "");
  if (!targetUserId) {
    return NextResponse.json({ error: "userId is required" }, { status: 400 });
  }

  if (body.account_status) {
    await admin
      .from("profiles")
      .update({ account_status: body.account_status })
      .eq("id", targetUserId);
  }

  if (typeof body.automation_suspended === "boolean") {
    await admin
      .from("profiles")
      .update({ automation_suspended: body.automation_suspended })
      .eq("id", targetUserId);
    if (body.automation_suspended) {
      await Promise.all([
        admin
          .from("job_preferences")
          .update({ agent_active: false })
          .eq("user_id", targetUserId),
        admin
          .from("user_job_schedules")
          .update({ enabled: false })
          .eq("user_id", targetUserId),
      ]);
    }
  }

  if (typeof body.daily_application_limit === "number") {
    await admin
      .from("job_preferences")
      .update({ daily_application_limit: body.daily_application_limit })
      .eq("user_id", targetUserId);
  }

  await writeAuditLog({
    userId: targetUserId,
    actorId: userId,
    action: "admin.user_updated",
    metadata: body,
  });

  return NextResponse.json({ success: true });
}
