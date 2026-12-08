import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient, writeAuditLog } from "@/lib/supabase/admin";
import { loadSuperadminInterviewConfig } from "@/lib/interview/types";
import type { StructuredResume } from "@/types/database";

const settingsPatchSchema = z.object({
  auto_kit_on_discovery: z.boolean().optional(),
  auto_kit_on_application: z.boolean().optional(),
  auto_mock_recommendations: z.boolean().optional(),
  telegram_notifications_enabled: z.boolean().optional(),
  preferred_difficulty: z.enum(["Beginner", "Intermediate", "Advanced", "Expert"]).optional(),
  default_question_count: z.number().int().min(3).max(35).optional(),
  preferred_duration_minutes: z.number().int().min(10).max(90).optional(),
  voice_enabled: z.boolean().optional(),
  retain_audio_consent: z.boolean().optional(),
  default_reminder_offsets: z.array(z.number().int().min(5).max(10080)).min(1).max(5).optional(),
});

export async function GET() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const admin = getSupabaseAdminClient();
  const adminConfig = await loadSuperadminInterviewConfig(admin);

  const [
    { data: settingsRow },
    { data: progressRow },
    { data: preparations },
    { data: prepQuestions },
    { data: sessions },
    { data: schedules },
    { data: savedQuestions },
    { data: matchedJobs },
    { data: resumeRows },
    { data: reminders },
  ] = await Promise.all([
    supabase.from("interview_settings").select("*").eq("user_id", user.id).maybeSingle(),
    supabase.from("interview_progress").select("*").eq("user_id", user.id).maybeSingle(),
    supabase
      .from("interview_preparations")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(25),
    supabase
      .from("interview_questions")
      .select("*")
      .eq("user_id", user.id)
      .not("preparation_id", "is", null)
      .order("order_index", { ascending: true })
      .limit(400),
    supabase
      .from("interview_sessions")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(30),
    supabase
      .from("interview_schedules")
      .select("*")
      .eq("user_id", user.id)
      .order("scheduled_at_utc", { ascending: true })
      .limit(40),
    supabase
      .from("interview_questions")
      .select("*")
      .eq("user_id", user.id)
      .eq("saved_for_practice", true)
      .order("created_at", { ascending: false })
      .limit(60),
    supabase
      .from("job_matches")
      .select("job_id, match_score, job:jobs(id, title, company, location, company_website, requirements)")
      .eq("user_id", user.id)
      .order("match_score", { ascending: false })
      .limit(25),
    supabase
      .from("resumes")
      .select("id, file_name, is_primary, structured_resume")
      .eq("user_id", user.id)
      .order("is_primary", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(1),
    supabase
      .from("interview_reminders")
      .select("id, schedule_id, offset_minutes, scheduled_for_utc, status, sent_at")
      .eq("user_id", user.id)
      .order("scheduled_for_utc", { ascending: true })
      .limit(60),
  ]);

  let settings = settingsRow;
  if (!settings) {
    const defaultPayload = {
      user_id: user.id,
      auto_kit_on_discovery: true,
      auto_kit_on_application: true,
      auto_mock_recommendations: true,
      telegram_notifications_enabled: true,
      preferred_difficulty: "Intermediate" as const,
      default_question_count: Math.min(adminConfig.max_question_count, adminConfig.default_question_count),
      preferred_duration_minutes: Math.min(adminConfig.max_session_duration_minutes, 30),
      voice_enabled: true,
      retain_audio_consent: false,
      default_reminder_offsets: [1440, 180, 30],
    };
    const { data: inserted } = await supabase
      .from("interview_settings")
      .upsert(defaultPayload, { onConflict: "user_id" })
      .select("*")
      .maybeSingle();
    settings = inserted ?? defaultPayload;
  }

  const questionsByPrep: Record<string, unknown[]> = {};
  for (const q of prepQuestions || []) {
    const pid = String(q.preparation_id || "");
    if (!pid) continue;
    if (!questionsByPrep[pid]) questionsByPrep[pid] = [];
    questionsByPrep[pid].push(q);
  }

  const primaryResume = resumeRows?.[0] || null;
  const structured = (primaryResume?.structured_resume || null) as StructuredResume | null;

  return NextResponse.json({
    adminConfig,
    settings,
    progress: progressRow || {
      completed_sessions: 0,
      average_score: 0,
      technical_score: 0,
      communication_score: 0,
      behavioral_score: 0,
      weak_skills: [],
      recurring_mistakes: [],
      recommended_topics: [],
      score_history: [],
      last_session_id: null,
    },
    preparations: (preparations || []).map((prep) => ({
      ...prep,
      questions: questionsByPrep[prep.id] || [],
    })),
    sessions: sessions || [],
    schedules: schedules || [],
    reminders: reminders || [],
    savedQuestions: savedQuestions || [],
    matchedJobs: matchedJobs || [],
    resumeSummary: primaryResume
      ? {
          id: primaryResume.id,
          file_name: primaryResume.file_name,
          skillsCount: structured?.skills?.length || 0,
          experienceCount: structured?.experience?.length || 0,
          projectsCount: structured?.projects?.length || 0,
          topSkills: (structured?.skills || []).slice(0, 12),
          targetRoles: (structured?.experience || []).map((e) => e.role).filter(Boolean).slice(0, 6),
        }
      : null,
  });
}

export async function PATCH(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const parsed = settingsPatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid interview settings", details: parsed.error.flatten() }, { status: 400 });
  }

  const admin = getSupabaseAdminClient();
  const adminConfig = await loadSuperadminInterviewConfig(admin);
  const updates = { ...parsed.data };
  if (typeof updates.default_question_count === "number") {
    updates.default_question_count = Math.min(adminConfig.max_question_count, updates.default_question_count);
  }
  if (typeof updates.preferred_duration_minutes === "number") {
    updates.preferred_duration_minutes = Math.min(
      adminConfig.max_session_duration_minutes,
      updates.preferred_duration_minutes
    );
  }

  const { data, error } = await supabase
    .from("interview_settings")
    .upsert(
      {
        user_id: user.id,
        ...updates,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" }
    )
    .select("*")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  await writeAuditLog({
    userId: user.id,
    action: "interview.settings_updated",
    resourceType: "interview_settings",
    resourceId: data.id,
    metadata: updates,
  });

  return NextResponse.json({ success: true, settings: data });
}

export async function DELETE() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await Promise.all([
    supabase.from("interview_evaluations").delete().eq("user_id", user.id),
    supabase.from("interview_answers").delete().eq("user_id", user.id),
    supabase.from("interview_sessions").delete().eq("user_id", user.id),
    supabase.from("interview_questions").delete().eq("user_id", user.id),
    supabase.from("interview_preparations").delete().eq("user_id", user.id),
    supabase.from("interview_progress").delete().eq("user_id", user.id),
  ]);

  await writeAuditLog({
    userId: user.id,
    action: "interview.practice_history_deleted",
    resourceType: "interview_sessions",
    metadata: {},
  });

  return NextResponse.json({ success: true });
}
