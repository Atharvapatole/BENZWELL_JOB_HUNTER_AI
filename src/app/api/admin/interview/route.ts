import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSuperadmin } from "@/lib/auth/admin-guard";
import {
  DEFAULT_SUPERADMIN_INTERVIEW_CONFIG,
  loadSuperadminInterviewConfig,
} from "@/lib/interview/types";
import { processDueInterviewReminders } from "@/lib/interview/reminders";
import { writeAuditLog } from "@/lib/supabase/admin";

const adminConfigSchema = z.object({
  action: z.enum(["save_config", "process_reminders"]).optional(),
  enabled: z.boolean().optional(),
  auto_prep_enabled: z.boolean().optional(),
  default_question_count: z.number().int().min(3).max(35).optional(),
  max_question_count: z.number().int().min(5).max(50).optional(),
  max_session_duration_minutes: z.number().int().min(10).max(120).optional(),
  voice_enabled: z.boolean().optional(),
  telegram_notifications_enabled: z.boolean().optional(),
  reminders_enabled: z.boolean().optional(),
});

export async function GET() {
  const guard = await requireSuperadmin();
  if (!guard.ok) return guard.response;
  const { admin } = guard;

  const config = await loadSuperadminInterviewConfig(admin);

  const [
    { data: preps },
    { data: sessions },
    { data: schedules },
    { data: pendingReminders },
    { data: failedPreps },
    { data: failedReminders },
  ] = await Promise.all([
    admin.from("interview_preparations").select("id, status, generation_source, company_name, job_title, created_at").order("created_at", { ascending: false }).limit(50),
    admin.from("interview_sessions").select("id, status, overall_score, mode, created_at").order("created_at", { ascending: false }).limit(50),
    admin.from("interview_schedules").select("id, status, scheduled_at_utc").limit(50),
    admin.from("interview_reminders").select("id").eq("status", "pending"),
    admin
      .from("interview_preparations")
      .select("id, user_id, company_name, job_title, error_message, created_at")
      .eq("status", "failed")
      .order("created_at", { ascending: false })
      .limit(15),
    admin
      .from("interview_reminders")
      .select("id, user_id, schedule_id, error_message, scheduled_for_utc, retry_count")
      .eq("status", "failed")
      .order("created_at", { ascending: false })
      .limit(15),
  ]);

  const completedSessions = (sessions || []).filter((s) => s.status === "completed");
  const avgPracticeScore =
    completedSessions.length > 0
      ? Math.round(
          completedSessions.reduce((acc, s) => acc + Number(s.overall_score || 0), 0) /
            completedSessions.length
        )
      : 0;

  return NextResponse.json({
    config,
    stats: {
      totalPreparations: preps?.length ?? 0,
      autoPreparations: (preps || []).filter((p) => p.generation_source !== "manual").length,
      totalSessions: sessions?.length ?? 0,
      completedSessions: completedSessions.length,
      voiceSessions: (sessions || []).filter((s) => s.mode === "voice").length,
      avgPracticeScore,
      upcomingInterviews: (schedules || []).filter((s) => s.status === "Upcoming").length,
      pendingReminders: pendingReminders?.length ?? 0,
    },
    failedPreparations: failedPreps || [],
    failedReminders: failedReminders || [],
  });
}

export async function POST(request: Request) {
  const guard = await requireSuperadmin();
  if (!guard.ok) return guard.response;
  const { admin } = guard;

  const body = await request.json().catch(() => ({}));
  const parsed = adminConfigSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid Superadmin Interview Coach config", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  if (parsed.data.action === "process_reminders") {
    const result = await processDueInterviewReminders({ admin });
    return NextResponse.json({ success: true, reminderSweep: result });
  }

  const current = await loadSuperadminInterviewConfig(admin);
  const nextConfig = {
    enabled: parsed.data.enabled ?? current.enabled ?? DEFAULT_SUPERADMIN_INTERVIEW_CONFIG.enabled,
    auto_prep_enabled:
      parsed.data.auto_prep_enabled ??
      current.auto_prep_enabled ??
      DEFAULT_SUPERADMIN_INTERVIEW_CONFIG.auto_prep_enabled,
    default_question_count:
      parsed.data.default_question_count ?? current.default_question_count,
    max_question_count: Math.max(
      parsed.data.default_question_count ?? current.default_question_count,
      parsed.data.max_question_count ?? current.max_question_count
    ),
    max_session_duration_minutes:
      parsed.data.max_session_duration_minutes ?? current.max_session_duration_minutes,
    voice_enabled: parsed.data.voice_enabled ?? current.voice_enabled,
    telegram_notifications_enabled:
      parsed.data.telegram_notifications_enabled ?? current.telegram_notifications_enabled,
    reminders_enabled: parsed.data.reminders_enabled ?? current.reminders_enabled,
  };

  const { error } = await admin.from("admin_settings").upsert(
    {
      setting_key: "interview_coach_config",
      setting_value: nextConfig,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "setting_key" }
  );

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  await writeAuditLog({
    userId: guard.userId,
    action: "admin.interview_coach_config_updated",
    resourceType: "admin_settings",
    resourceId: "interview_coach_config",
    metadata: nextConfig,
  });

  return NextResponse.json({ success: true, config: nextConfig });
}
