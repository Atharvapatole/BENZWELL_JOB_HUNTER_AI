import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { evaluateInterviewAnswer } from "@/lib/interview/evaluator";
import type { InterviewQuestionRecord, StructuredResume } from "@/types/database";

const answerSubmitSchema = z.object({
  questionId: z.string().uuid(),
  answerText: z.string().trim().min(2).max(12000),
  answerMode: z.enum(["text", "voice"]).default("text"),
  transcriptConfidence: z.number().min(0).max(1).nullable().optional(),
  audioDurationSeconds: z.number().int().min(0).max(3600).nullable().optional(),
  retainAudioConsent: z.boolean().default(false),
  audioMetadata: z.record(z.string(), z.unknown()).optional(),
  advanceIndex: z.number().int().min(0).optional(),
});

const saveImprovedSchema = z.object({
  questionId: z.string().uuid(),
  savedImprovedAnswer: z.string().trim().min(2).max(12000),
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
  const parsed = answerSubmitSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Answer text is required.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const admin = getSupabaseAdminClient();
  const db = admin ?? supabase;

  const [{ data: session }, { data: question }, { data: resumeRows }] = await Promise.all([
    db
      .from("interview_sessions")
      .select("id, user_id, current_index, question_count")
      .eq("id", sessionId)
      .eq("user_id", user.id)
      .maybeSingle(),
    db
      .from("interview_questions")
      .select("*")
      .eq("id", parsed.data.questionId)
      .eq("session_id", sessionId)
      .eq("user_id", user.id)
      .maybeSingle(),
    db
      .from("resumes")
      .select("structured_resume")
      .eq("user_id", user.id)
      .order("is_primary", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(1),
  ]);

  if (!session || !question) {
    return NextResponse.json(
      { error: "Interview session or question not found." },
      { status: 404 }
    );
  }

  // Enforce explicit audio retention consent: strip audio blobs/metadata unless user explicitly consented
  const safeAudioMetadata = parsed.data.retainAudioConsent
    ? parsed.data.audioMetadata || { consent: true }
    : { consent: false };

  const nowIso = new Date().toISOString();
  const { data: savedAnswer, error: ansErr } = await db
    .from("interview_answers")
    .upsert(
      {
        user_id: user.id,
        session_id: sessionId,
        question_id: question.id,
        answer_mode: parsed.data.answerMode,
        answer_text: parsed.data.answerText,
        transcript_confidence: parsed.data.transcriptConfidence ?? null,
        audio_duration_seconds: parsed.data.audioDurationSeconds ?? null,
        retain_audio_consent: parsed.data.retainAudioConsent,
        audio_metadata: safeAudioMetadata,
        updated_at: nowIso,
      },
      { onConflict: "session_id,question_id" }
    )
    .select("*")
    .single();

  if (ansErr || !savedAnswer) {
    return NextResponse.json(
      { error: ansErr?.message || "Failed saving answer" },
      { status: 500 }
    );
  }

  const resume = (resumeRows?.[0]?.structured_resume || null) as StructuredResume | null;
  const evaluationPayload = await evaluateInterviewAnswer({
    userId: user.id,
    question: question as InterviewQuestionRecord,
    answerText: parsed.data.answerText,
    resume,
  });

  // Replace any prior evaluation on re-submission for the same answer cleanly
  await db
    .from("interview_evaluations")
    .delete()
    .eq("answer_id", savedAnswer.id)
    .eq("user_id", user.id);

  const { data: savedEval, error: evalErr } = await db
    .from("interview_evaluations")
    .insert({
      user_id: user.id,
      session_id: sessionId,
      question_id: question.id,
      answer_id: savedAnswer.id,
      ...evaluationPayload,
    })
    .select("*")
    .single();

  if (evalErr) {
    return NextResponse.json({ error: evalErr.message }, { status: 500 });
  }

  if (typeof parsed.data.advanceIndex === "number") {
    await db
      .from("interview_sessions")
      .update({
        current_index: Math.min(session.question_count - 1, parsed.data.advanceIndex),
        updated_at: nowIso,
      })
      .eq("id", sessionId)
      .eq("user_id", user.id);
  }

  return NextResponse.json({
    success: true,
    answer: savedAnswer,
    evaluation: savedEval,
  });
}

export async function PATCH(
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
  const parsed = saveImprovedSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid improved answer payload" }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("interview_answers")
    .update({
      saved_improved_answer: parsed.data.savedImprovedAnswer,
      updated_at: new Date().toISOString(),
    })
    .eq("session_id", sessionId)
    .eq("question_id", parsed.data.questionId)
    .eq("user_id", user.id)
    .select("*")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ success: true, answer: data });
}
