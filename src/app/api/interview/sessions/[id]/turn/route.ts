import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient, writeAuditLog } from "@/lib/supabase/admin";
import { evaluateInterviewAnswer } from "@/lib/interview/evaluator";
import {
  buildComprehensiveLiveReport,
  generateNextConversationalTurn,
} from "@/lib/interview/conversation";
import { recomputeInterviewProgress } from "@/lib/interview/progress";
import { loadSuperadminInterviewConfig } from "@/lib/interview/types";
import { sendInterviewCoachNotification } from "@/lib/telegram/service";
import type {
  CoachGender,
  ConversationTurn,
  ExperienceLevel,
  InterviewEvaluationRecord,
  InterviewQuestionRecord,
  InterviewSessionRecord,
  SetupDifficulty,
  SetupInterviewType,
  StructuredResume,
} from "@/types/database";

const turnSchema = z.object({
  answerText: z.string().trim().min(1).max(12000),
  answerMode: z.enum(["text", "voice"]).default("text"),
  transcriptConfidence: z.number().min(0).max(1).nullable().optional(),
  audioDurationSeconds: z.number().int().min(0).max(3600).nullable().optional(),
  retainAudioConsent: z.boolean().default(false),
  audioMetadata: z.record(z.string(), z.unknown()).optional(),
  elapsedMinutes: z.number().min(0).max(180).default(0),
  turnIdempotencyKey: z.string().max(120).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id: sessionId } = await context.params;
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const parsed = turnSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Answer text cannot be empty.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const admin = getSupabaseAdminClient();
  const db = admin ?? supabase;
  const adminConfig = await loadSuperadminInterviewConfig(admin);

  const [{ data: sessionRow }, { data: resumeRows }, { data: existingQs }] = await Promise.all([
    db
      .from("interview_sessions")
      .select("*")
      .eq("id", sessionId)
      .eq("user_id", user.id)
      .maybeSingle(),
    db
      .from("resumes")
      .select("structured_resume")
      .eq("user_id", user.id)
      .order("is_primary", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(1),
    db
      .from("interview_questions")
      .select("*")
      .eq("session_id", sessionId)
      .eq("user_id", user.id)
      .order("order_index", { ascending: true }),
  ]);

  if (!sessionRow) {
    return NextResponse.json({ error: "Interview session not found." }, { status: 404 });
  }

  const session = sessionRow as InterviewSessionRecord;
  if (session.status === "completed") {
    return NextResponse.json(
      { error: "This interview session is already completed." },
      { status: 400 }
    );
  }

  const history = Array.isArray(session.conversation_history)
    ? ([...session.conversation_history] as ConversationTurn[])
    : [];

  // Duplicate turn guard (idempotency check)
  const lastTurn = history[history.length - 1];
  if (
    lastTurn &&
    lastTurn.role === "user" &&
    lastTurn.text.trim() === parsed.data.answerText.trim() &&
    Date.now() - Date.parse(lastTurn.timestamp) < 15_000
  ) {
    return NextResponse.json(
      { error: "Duplicate answer submission ignored cleanly." },
      { status: 409 }
    );
  }

  const resume = (resumeRows?.[0]?.structured_resume || null) as StructuredResume | null;
  const language = session.language || "en";
  const coachGender = (session.coach_gender || "female") as CoachGender;
  const experienceLevel = (session.experience_level || "Intermediate") as ExperienceLevel;
  const setupDifficulty = (session.setup_difficulty || "Medium") as SetupDifficulty;
  const setupInterviewType = (session.setup_interview_type || "General") as SetupInterviewType;
  const questions = (existingQs || []) as InterviewQuestionRecord[];

  const lastCoachTurn = [...history].reverse().find((t) => t.role === "coach") || null;
  const nowIso = new Date().toISOString();

  const userTurn: ConversationTurn = {
    id: `turn-u-${Date.now()}`,
    role: "user",
    text: parsed.data.answerText.trim(),
    language,
    stage: session.interview_stage || "core",
    questionNumber: session.current_question_number || 0,
    answerMode: parsed.data.answerMode,
    questionId: lastCoachTurn?.questionId ?? null,
    timestamp: nowIso,
  };

  let latestEval: InterviewEvaluationRecord | null = null;

  // Evaluate previous substantive question if one was asked
  if (lastCoachTurn?.questionId) {
    const targetQuestion = questions.find((q) => q.id === lastCoachTurn.questionId);
    if (targetQuestion) {
      const safeAudioMeta = parsed.data.retainAudioConsent
        ? parsed.data.audioMetadata || { consent: true }
        : { consent: false };

      const { data: savedAns } = await db
        .from("interview_answers")
        .upsert(
          {
            user_id: user.id,
            session_id: sessionId,
            question_id: targetQuestion.id,
            answer_mode: parsed.data.answerMode,
            answer_text: parsed.data.answerText.trim(),
            transcript_confidence: parsed.data.transcriptConfidence ?? null,
            audio_duration_seconds: parsed.data.audioDurationSeconds ?? null,
            retain_audio_consent: parsed.data.retainAudioConsent,
            audio_metadata: safeAudioMeta,
            updated_at: nowIso,
          },
          { onConflict: "session_id,question_id" }
        )
        .select("*")
        .single();

      if (savedAns) {
        const evalPayload = await evaluateInterviewAnswer({
          userId: user.id,
          question: targetQuestion,
          answerText: parsed.data.answerText.trim(),
          resume,
          language,
          experienceLevel,
        });

        await db
          .from("interview_evaluations")
          .delete()
          .eq("answer_id", savedAns.id)
          .eq("user_id", user.id);

        const { data: insertedEval } = await db
          .from("interview_evaluations")
          .insert({
            user_id: user.id,
            session_id: sessionId,
            question_id: targetQuestion.id,
            answer_id: savedAns.id,
            ...evalPayload,
          })
          .select("*")
          .single();

        if (insertedEval) {
          latestEval = insertedEval as InterviewEvaluationRecord;
          userTurn.rubricScore = latestEval.total_score;
        }
      }
    }
  }

  history.push(userTurn);

  const nextAiTurn = await generateNextConversationalTurn({
    userId: user.id,
    coachGender,
    language,
    jobTitle: session.job_title,
    companyName:
      session.company_name === "General Practice Interview" ? undefined : session.company_name,
    setupInterviewType,
    customTopic: session.custom_topic,
    experienceLevel,
    setupDifficulty,
    durationMinutes: session.duration_minutes || 15,
    elapsedMinutes: parsed.data.elapsedMinutes,
    currentQuestionNumber: session.current_question_number || 0,
    maxQuestions: session.question_count || 6,
    interviewStage: session.interview_stage || "greeting",
    history,
    latestUserAnswer: parsed.data.answerText.trim(),
    resume,
    preferredModel: adminConfig.preferred_ai_model || undefined,
  });

  if (nextAiTurn.action === "complete") {
    const coachClosingTurn: ConversationTurn = {
      id: `turn-c-${Date.now()}`,
      role: "coach",
      text: nextAiTurn.coachText,
      language,
      stage: "completed",
      questionNumber: nextAiTurn.nextQuestionNumber,
      isFollowUp: false,
      timestamp: new Date().toISOString(),
    };
    history.push(coachClosingTurn);

    const [{ data: allQs }, { data: allEvals }] = await Promise.all([
      db
        .from("interview_questions")
        .select("*")
        .eq("session_id", sessionId)
        .eq("user_id", user.id)
        .order("order_index", { ascending: true }),
      db
        .from("interview_evaluations")
        .select("*")
        .eq("session_id", sessionId)
        .eq("user_id", user.id),
    ]);

    const fullReport = await buildComprehensiveLiveReport({
      userId: user.id,
      language,
      jobTitle: session.job_title,
      companyName: session.company_name,
      experienceLevel,
      questions: (allQs || []) as InterviewQuestionRecord[],
      evaluations: (allEvals || []) as InterviewEvaluationRecord[],
    });

    const completedAt = new Date().toISOString();
    const { data: completedSession } = await db
      .from("interview_sessions")
      .update({
        status: "completed",
        live_state: "INTERVIEW_COMPLETED",
        interview_stage: "completed",
        completed_at: completedAt,
        conversation_history: history,
        overall_score: fullReport.overall_score,
        technical_score: fullReport.technical_score,
        communication_score: fullReport.communication_score,
        behavioral_score: fullReport.behavioral_score,
        report_summary: {
          ...fullReport,
          disclaimer:
            "Practice assessment only: scores measure structured practice performance and do not guarantee real hiring outcomes.",
        },
      })
      .eq("id", sessionId)
      .eq("user_id", user.id)
      .select("*")
      .single();

    const progress = await recomputeInterviewProgress({
      admin: db,
      userId: user.id,
      lastSessionId: sessionId,
    });

    await sendInterviewCoachNotification({
      admin: db,
      userId: user.id,
      type: "session_completed",
      payload: {
        sessionTitle: session.title,
        overallScore: fullReport.overall_score,
        weakSkills: progress?.weak_skills || [],
      },
    }).catch(() => undefined);

    await writeAuditLog({
      userId: user.id,
      action: "interview.live_session_completed",
      resourceType: "interview_session",
      resourceId: sessionId,
      metadata: { overall_score: fullReport.overall_score, answered_count: fullReport.answered_count },
    });

    return NextResponse.json({
      success: true,
      completed: true,
      session: completedSession,
      coachTurn: coachClosingTurn,
      evaluation: latestEval,
      usedAi: nextAiTurn.usedAi,
      providerError: nextAiTurn.providerError ?? null,
    });
  }

  // Insert dynamic question record (sample/ideal outline kept server-side until completed)
  const { data: createdQuestion } = await db
    .from("interview_questions")
    .insert({
      user_id: user.id,
      preparation_id: null,
      session_id: sessionId,
      order_index: questions.length,
      category: nextAiTurn.questionCategory,
      difficulty: nextAiTurn.adaptedDifficulty,
      question_text: nextAiTurn.coachText,
      skill_evaluated: nextAiTurn.skillEvaluated,
      why_it_matters: `${setupInterviewType} assessment (${experienceLevel})`,
      suggested_structure:
        nextAiTurn.questionCategory === "behavioral" ? "STAR Method" : "Direct Context -> Approach -> Outcome",
      relevant_resume_experience: (resume?.skills || []).slice(0, 4).join(", "),
      sample_answer: nextAiTurn.idealOutlinePrivate || "Focus on concrete actions and verifiable outcomes.",
      needs_user_context: false,
      saved_for_practice: false,
    })
    .select("*")
    .single();

  const coachTurn: ConversationTurn = {
    id: `turn-c-${Date.now()}`,
    role: "coach",
    text: nextAiTurn.coachText,
    language,
    stage: nextAiTurn.nextStage,
    questionNumber: nextAiTurn.nextQuestionNumber,
    isFollowUp: nextAiTurn.action === "follow_up",
    questionId: createdQuestion?.id ?? null,
    timestamp: new Date().toISOString(),
  };
  history.push(coachTurn);

  const nextLiveState = nextAiTurn.action === "follow_up" ? "FOLLOW_UP" : "COACH_SPEAKING";
  const { data: updatedSession, error: updErr } = await db
    .from("interview_sessions")
    .update({
      live_state: nextLiveState,
      interview_stage: nextAiTurn.nextStage,
      current_question_number: nextAiTurn.nextQuestionNumber,
      current_index: questions.length,
      conversation_history: history,
      updated_at: new Date().toISOString(),
    })
    .eq("id", sessionId)
    .eq("user_id", user.id)
    .select("*")
    .single();

  if (updErr) {
    return NextResponse.json({ error: updErr.message }, { status: 500 });
  }

  return NextResponse.json({
    success: true,
    completed: false,
    session: updatedSession,
    coachTurn,
    question: createdQuestion,
    evaluation: latestEval,
    usedAi: nextAiTurn.usedAi,
    providerError: nextAiTurn.providerError ?? null,
  });
}
