import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient, writeAuditLog } from "@/lib/supabase/admin";
import { recomputeInterviewProgress } from "@/lib/interview/progress";
import { sendInterviewCoachNotification } from "@/lib/telegram/service";
import type { InterviewEvaluationRecord } from "@/types/database";

const sessionPatchSchema = z.object({
  action: z.enum(["pause", "resume", "complete", "abandon", "set_index"]).optional(),
  currentIndex: z.number().int().min(0).optional(),
});

const TECHNICAL_CATS = new Set(["technical", "problem_solving", "role"]);
const COMM_CATS = new Set(["communication", "hr", "company"]);
const BEH_CATS = new Set(["behavioral", "leadership", "experience", "situational"]);

function avg(nums: number[]): number {
  if (nums.length === 0) return 0;
  return Math.round(nums.reduce((a, b) => a + b, 0) / nums.length);
}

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

  if (parsed.data.action === "pause") {
    updates.status = "paused";
    updates.paused_at = nowIso;
  } else if (parsed.data.action === "resume") {
    updates.status = "active";
    updates.paused_at = null;
  } else if (parsed.data.action === "abandon") {
    updates.status = "abandoned";
  } else if (parsed.data.action === "complete") {
    const { data: evalRows } = await db
      .from("interview_evaluations")
      .select("*")
      .eq("session_id", id)
      .eq("user_id", user.id);

    const evals = (evalRows || []) as InterviewEvaluationRecord[];
    const overall = avg(evals.map((e) => e.total_score));
    const techScores = evals.filter((e) => TECHNICAL_CATS.has(e.category)).map((e) => e.total_score);
    const commScores = evals.filter((e) => COMM_CATS.has(e.category)).map((e) => e.total_score);
    const behScores = evals.filter((e) => BEH_CATS.has(e.category)).map((e) => e.total_score);

    const strengths = Array.from(
      new Set(evals.flatMap((e) => e.strengths || []).filter(Boolean))
    ).slice(0, 6);
    const improvements = Array.from(
      new Set(evals.flatMap((e) => e.improvements || []).filter(Boolean))
    ).slice(0, 6);
    const missingSkills = Array.from(
      new Set(evals.flatMap((e) => e.next_skills || []).filter(Boolean))
    ).slice(0, 6);

    const starApplicable = evals.filter((e) => e.star_analysis?.applicable);
    const starCompleteCount = starApplicable.filter(
      (e) => (e.star_analysis?.missing_components?.length ?? 0) === 0
    ).length;

    updates.status = "completed";
    updates.completed_at = nowIso;
    updates.overall_score = overall;
    updates.technical_score = techScores.length > 0 ? avg(techScores) : overall;
    updates.communication_score = commScores.length > 0 ? avg(commScores) : overall;
    updates.behavioral_score = behScores.length > 0 ? avg(behScores) : overall;
    updates.report_summary = {
      answered_count: evals.length,
      overall_score: overall,
      strengths,
      priority_improvements: improvements,
      focus_skills: missingSkills,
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
