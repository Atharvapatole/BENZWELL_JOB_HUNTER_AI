import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient, writeAuditLog } from "@/lib/supabase/admin";
import { recomputeInterviewProgress } from "@/lib/interview/progress";
import { buildComprehensiveLiveReport } from "@/lib/interview/conversation";
import { sendInterviewCoachNotification } from "@/lib/telegram/service";
import type {
  ExperienceLevel,
  InterviewEvaluationRecord,
  InterviewQuestionRecord,
} from "@/types/database";

const sessionPatchSchema = z.object({
  action: z.enum(["pause", "resume", "complete", "abandon", "set_index"]).optional(),
  currentIndex: z.number().int().min(0).optional(),
  liveState: z
    .enum([
      "INITIALIZING",
      "READY",
      "COACH_SPEAKING",
      "WAITING_FOR_USER",
      "USER_SPEAKING",
      "TRANSCRIBING",
      "AI_THINKING",
      "FOLLOW_UP",
      "INTERVIEW_COMPLETED",
      "ERROR",
    ])
    .optional(),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const [{ data: session }, { data: questions }, { data: answers }, { data: evaluations }] =
    await Promise.all([
      supabase
        .from("interview_sessions")
        .select("*")
        .eq("id", id)
        .eq("user_id", user.id)
        .maybeSingle(),
      supabase
        .from("interview_questions")
        .select("*")
        .eq("session_id", id)
        .eq("user_id", user.id)
        .order("order_index", { ascending: true }),
      supabase
        .from("interview_answers")
        .select("*")
        .eq("session_id", id)
        .eq("user_id", user.id)
        .order("created_at", { ascending: true }),
      supabase
        .from("interview_evaluations")
        .select("*")
        .eq("session_id", id)
        .eq("user_id", user.id)
        .order("created_at", { ascending: true }),
    ]);

  if (!session) {
    return NextResponse.json({ error: "Interview session not found" }, { status: 404 });
  }

  return NextResponse.json({
    session,
    questions: questions || [],
    answers: answers || [],
    evaluations: evaluations || [],
  });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const parsed = sessionPatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid session action" }, { status: 400 });
  }

  const admin = getSupabaseAdminClient();
  const db = admin ?? supabase;

  const { data: existing } = await db
    .from("interview_sessions")
    .select("*")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: "Interview session not found" }, { status: 404 });
  }

  const nowIso = new Date().toISOString();
  const updates: Record<string, unknown> = { updated_at: nowIso };
  if (typeof parsed.data.currentIndex === "number") {
    updates.current_index = parsed.data.currentIndex;
  }
  if (parsed.data.liveState) {
    updates.live_state = parsed.data.liveState;
  }

  if (parsed.data.action === "pause") {
    updates.status = "paused";
    updates.paused_at = nowIso;
  } else if (parsed.data.action === "resume") {
    updates.status = "active";
    updates.paused_at = null;
  } else if (parsed.data.action === "abandon") {
    updates.status = "abandoned";
    updates.live_state = "INTERVIEW_COMPLETED";
  } else if (parsed.data.action === "complete") {
    const [{ data: qRows }, { data: evalRows }] = await Promise.all([
      db
        .from("interview_questions")
        .select("*")
        .eq("session_id", id)
        .eq("user_id", user.id)
        .order("order_index", { ascending: true }),
      db
        .from("interview_evaluations")
        .select("*")
        .eq("session_id", id)
        .eq("user_id", user.id),
    ]);

    const evals = (evalRows || []) as InterviewEvaluationRecord[];
    const qs = (qRows || []) as InterviewQuestionRecord[];
    const fullReport = await buildComprehensiveLiveReport({
      userId: user.id,
      language: String(existing.language || "en"),
      jobTitle: String(existing.job_title || "Target Role"),
      companyName: String(existing.company_name || ""),
      experienceLevel: (existing.experience_level || "Intermediate") as ExperienceLevel,
      questions: qs,
      evaluations: evals,
    });

    const starApplicable = evals.filter((e) => e.star_analysis?.applicable);
    const starCompleteCount = starApplicable.filter(
      (e) => (e.star_analysis?.missing_components?.length ?? 0) === 0
    ).length;

    updates.status = "completed";
    updates.live_state = "INTERVIEW_COMPLETED";
    updates.interview_stage = "completed";
    updates.completed_at = nowIso;
    updates.overall_score = fullReport.overall_score;
    updates.technical_score = fullReport.technical_score;
    updates.communication_score = fullReport.communication_score;
    updates.behavioral_score = fullReport.behavioral_score;
    updates.report_summary = {
      ...fullReport,
      priority_improvements: fullReport.weaknesses,
      star_readiness:
        starApplicable.length > 0
          ? `${starCompleteCount}/${starApplicable.length} behavioral answers covered all STAR elements`
          : "No behavioral STAR questions in this session",
      disclaimer:
        "Practice assessment only: scores measure structured practice communication and do not guarantee hiring decisions.",
    };
  }

  const { data: updatedSession, error: updateErr } = await db
    .from("interview_sessions")
    .update(updates)
    .eq("id", id)
    .eq("user_id", user.id)
    .select("*")
    .single();

  if (updateErr) {
    return NextResponse.json({ error: updateErr.message }, { status: 400 });
  }

  let progress = null;
  if (parsed.data.action === "complete") {
    progress = await recomputeInterviewProgress({
      admin: db,
      userId: user.id,
      lastSessionId: id,
    });

    await sendInterviewCoachNotification({
      admin: db,
      userId: user.id,
      type: "session_completed",
      payload: {
        sessionTitle: updatedSession.title,
        overallScore: updatedSession.overall_score ?? 0,
        weakSkills: progress?.weak_skills || [],
      },
    }).catch(() => undefined);

    if (progress && progress.weak_skills.length > 0 && (updatedSession.overall_score ?? 100) < 70) {
      await sendInterviewCoachNotification({
        admin: db,
        userId: user.id,
        type: "weakness_detected",
        payload: {
          weakSkills: progress.weak_skills,
        },
      }).catch(() => undefined);
    }

    await writeAuditLog({
      userId: user.id,
      action: "interview.session_completed",
      resourceType: "interview_session",
      resourceId: id,
      metadata: {
        overall_score: updatedSession.overall_score,
      },
    });
  }

  return NextResponse.json({
    success: true,
    session: updatedSession,
    progress,
  });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { error } = await supabase
    .from("interview_sessions")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ success: true });
}
