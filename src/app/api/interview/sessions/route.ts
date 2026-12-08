import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient, writeAuditLog } from "@/lib/supabase/admin";
import { generatePersonalizedInterviewQuestions } from "@/lib/interview/generator";
import { buildOpeningCoachTurn } from "@/lib/interview/conversation";
import {
  INTERVIEW_CATEGORIES,
  loadSuperadminInterviewConfig,
} from "@/lib/interview/types";
import type {
  InterviewQuestionCategory,
  InterviewQuestionRecord,
  StructuredResume,
} from "@/types/database";

const startSessionSchema = z.object({
  preparationId: z.string().uuid().optional().nullable(),
  jobId: z.string().uuid().optional().nullable(),
  title: z.string().trim().max(180).optional(),
  companyName: z.string().trim().max(160).optional(),
  jobTitle: z.string().trim().min(1).max(180).optional(),
  interviewType: z
    .enum([
      "mixed",
      "technical",
      "hr",
      "behavioral",
      "situational",
      "company",
      "role",
      "problem_solving",
      "communication",
      "leadership",
    ])
    .default("mixed"),
  difficulty: z
    .enum(["Beginner", "Intermediate", "Advanced", "Expert"])
    .default("Intermediate"),
  mode: z.enum(["text", "voice"]).default("voice"),
  durationMinutes: z.number().int().min(5).max(120).default(15),
  questionCount: z.number().int().min(1).max(35).default(6),
  focusWeaknesses: z.array(z.string().trim().max(100)).max(8).optional(),
  liveMode: z.boolean().default(false),
  coachGender: z.enum(["female", "male"]).default("female"),
  language: z.string().trim().min(2).max(24).default("en"),
  experienceLevel: z
    .enum(["Fresher", "Entry-Level", "Intermediate", "Experienced"])
    .default("Intermediate"),
  setupDifficulty: z.enum(["Easy", "Medium", "Hard"]).default("Medium"),
  setupInterviewType: z
    .enum(["HR", "Technical", "Behavioral", "Managerial", "General", "Custom"])
    .default("General"),
  industry: z.string().trim().max(120).optional().nullable(),
  customTopic: z.string().trim().max(200).optional().nullable(),
});

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const parsed = startSessionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid mock interview session configuration", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const admin = getSupabaseAdminClient();
  const db = admin ?? supabase;
  const adminConfig = await loadSuperadminInterviewConfig(admin);
  if (!adminConfig.enabled) {
    return NextResponse.json(
      { error: "Interview Coach is currently disabled by an administrator." },
      { status: 403 }
    );
  }

  const safeMode: "text" | "voice" =
    parsed.data.mode === "voice" && adminConfig.voice_enabled ? "voice" : "text";
  const cappedQuestions = Math.min(adminConfig.max_question_count || 35, parsed.data.questionCount);
  const cappedDuration = Math.min(
    adminConfig.max_session_duration_minutes || 60,
    parsed.data.durationMinutes
  );

  let companyName = parsed.data.companyName || "";
  let jobTitle = parsed.data.jobTitle || "";
  let jobDescription = "";
  let requiredSkills: string[] = [];
  let jobId = parsed.data.jobId ?? null;
  let existingPrepQuestions: InterviewQuestionRecord[] = [];

  if (parsed.data.preparationId) {
    const [{ data: prep }, { data: pQuestions }] = await Promise.all([
      db
        .from("interview_preparations")
        .select("*")
        .eq("id", parsed.data.preparationId)
        .eq("user_id", user.id)
        .maybeSingle(),
      db
        .from("interview_questions")
        .select("*")
        .eq("preparation_id", parsed.data.preparationId)
        .eq("user_id", user.id)
        .order("order_index", { ascending: true }),
    ]);

    if (!prep) {
      return NextResponse.json({ error: "Selected preparation kit not found." }, { status: 404 });
    }
    companyName = companyName || prep.company_name;
    jobTitle = jobTitle || prep.job_title;
    jobId = jobId || prep.job_id;
    existingPrepQuestions = (pQuestions || []) as InterviewQuestionRecord[];
  }

  if (jobId) {
    const { data: jobRow } = await db.from("jobs").select("*").eq("id", jobId).maybeSingle();
    if (jobRow) {
      companyName = companyName || jobRow.company;
      jobTitle = jobTitle || jobRow.title;
      jobDescription = jobRow.description || "";
      requiredSkills = jobRow.requirements || [];
    }
  }

  if (!jobTitle) {
    return NextResponse.json(
      { error: "Provide a Target Job Role (or select a Preparation Kit)." },
      { status: 400 }
    );
  }
  if (!companyName) {
    companyName = "General Practice Interview";
  }

  const [{ data: resumeRows }, { data: progressRow }] = await Promise.all([
    db
      .from("resumes")
      .select("structured_resume")
      .eq("user_id", user.id)
      .order("is_primary", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(1),
    db.from("interview_progress").select("weak_skills").eq("user_id", user.id).maybeSingle(),
  ]);

  const resume = (resumeRows?.[0]?.structured_resume || null) as StructuredResume | null;
  const focusWeaknesses =
    parsed.data.focusWeaknesses && parsed.data.focusWeaknesses.length > 0
      ? parsed.data.focusWeaknesses
      : ((progressRow?.weak_skills as string[] | undefined) || []).slice(0, 4);

  const sessionTitle =
    parsed.data.title ||
    `${jobTitle}${companyName !== "General Practice Interview" ? ` — ${companyName}` : ""} (${parsed.data.liveMode ? parsed.data.setupInterviewType : parsed.data.interviewType === "mixed" ? "Full Mock" : parsed.data.interviewType})`;

  if (parsed.data.liveMode) {
    const mappedDbType =
      parsed.data.setupInterviewType === "HR"
        ? "hr"
        : parsed.data.setupInterviewType === "Technical"
          ? "technical"
          : parsed.data.setupInterviewType === "Behavioral"
            ? "behavioral"
            : parsed.data.setupInterviewType === "Managerial"
              ? "leadership"
              : "mixed";
    const mappedDbDifficulty =
      parsed.data.setupDifficulty === "Easy"
        ? "Beginner"
        : parsed.data.setupDifficulty === "Hard"
          ? "Advanced"
          : "Intermediate";
    const dynamicMaxQuestions = Math.min(
      adminConfig.max_question_count || 35,
      Math.max(4, Math.round(cappedDuration / 2.5))
    );
    const openingTurn = buildOpeningCoachTurn({
      language: parsed.data.language,
      coachGender: parsed.data.coachGender,
      jobTitle,
      companyName: companyName === "General Practice Interview" ? undefined : companyName,
    });

    const { data: liveSessionRow, error: liveErr } = await db
      .from("interview_sessions")
      .insert({
        user_id: user.id,
        preparation_id: parsed.data.preparationId ?? null,
        job_id: jobId,
        title: sessionTitle,
        company_name: companyName,
        job_title: jobTitle,
        interview_type: mappedDbType,
        difficulty: mappedDbDifficulty,
        mode: safeMode,
        duration_minutes: cappedDuration,
        question_count: dynamicMaxQuestions,
        current_index: 0,
        status: "active",
        focus_weaknesses: focusWeaknesses,
        coach_gender: parsed.data.coachGender,
        language: parsed.data.language,
        experience_level: parsed.data.experienceLevel,
        setup_difficulty: parsed.data.setupDifficulty,
        setup_interview_type: parsed.data.setupInterviewType,
        industry: parsed.data.industry ?? null,
        custom_topic: parsed.data.customTopic ?? null,
        live_state: "COACH_SPEAKING",
        interview_stage: "greeting",
        current_question_number: 0,
        conversation_history: [openingTurn],
        config_snapshot: {
          coachGender: parsed.data.coachGender,
          language: parsed.data.language,
          experienceLevel: parsed.data.experienceLevel,
          setupDifficulty: parsed.data.setupDifficulty,
          setupInterviewType: parsed.data.setupInterviewType,
          customTopic: parsed.data.customTopic ?? null,
          durationMinutes: cappedDuration,
          jobTitle,
          companyName,
          mode: safeMode,
        },
      })
      .select("*")
      .single();

    if (liveErr || !liveSessionRow) {
      return NextResponse.json(
        { error: liveErr?.message || "Could not start live interview session" },
        { status: 500 }
      );
    }

    await writeAuditLog({
      userId: user.id,
      action: "interview.live_session_started",
      resourceType: "interview_session",
      resourceId: liveSessionRow.id,
      metadata: {
        coachGender: parsed.data.coachGender,
        language: parsed.data.language,
        setupInterviewType: parsed.data.setupInterviewType,
        experienceLevel: parsed.data.experienceLevel,
        durationMinutes: cappedDuration,
      },
    });

    return NextResponse.json({
      success: true,
      session: liveSessionRow,
      questions: [],
      openingTurn,
    });
  }

  // Select matching questions from existing prep kit or generate fresh tailored questions
  let chosenTemplates: Array<{
    category: InterviewQuestionCategory;
    question_text: string;
    skill_evaluated: string;
    why_it_matters: string;
    suggested_structure: string;
    relevant_resume_experience: string;
    sample_answer: string;
    needs_user_context: boolean;
    context_prompt: string | null;
  }> = [];

  if (existingPrepQuestions.length > 0 && focusWeaknesses.length === 0) {
    const filtered =
      parsed.data.interviewType === "mixed"
        ? existingPrepQuestions
        : existingPrepQuestions.filter((q) => q.category === parsed.data.interviewType);
    const pool = filtered.length >= cappedQuestions ? filtered : existingPrepQuestions;
    chosenTemplates = pool.slice(0, cappedQuestions).map((q) => ({
      category: q.category,
      question_text: q.question_text,
      skill_evaluated: q.skill_evaluated,
      why_it_matters: q.why_it_matters,
      suggested_structure: q.suggested_structure,
      relevant_resume_experience: q.relevant_resume_experience,
      sample_answer: q.sample_answer,
      needs_user_context: q.needs_user_context,
      context_prompt: q.context_prompt,
    }));
  }

  if (chosenTemplates.length < cappedQuestions) {
    const targetCategories: InterviewQuestionCategory[] =
      parsed.data.interviewType === "mixed"
        ? [...INTERVIEW_CATEGORIES]
        : [parsed.data.interviewType as InterviewQuestionCategory];
    const generated = await generatePersonalizedInterviewQuestions({
      userId: user.id,
      companyName,
      jobTitle,
      jobDescription,
      requiredSkills,
      resume,
      difficulty: parsed.data.difficulty,
      count: cappedQuestions,
      categories: targetCategories,
      focusWeaknesses,
    });
    const needed = cappedQuestions - chosenTemplates.length;
    chosenTemplates = chosenTemplates.concat(
      generated.questions.slice(0, needed).map((q) => ({
        category: q.category,
        question_text: q.question_text,
        skill_evaluated: q.skill_evaluated,
        why_it_matters: q.why_it_matters,
        suggested_structure: q.suggested_structure,
        relevant_resume_experience: q.relevant_resume_experience,
        sample_answer: q.sample_answer,
        needs_user_context: q.needs_user_context,
        context_prompt: q.context_prompt ?? null,
      }))
    );
  }

  const { data: sessionRow, error: sessErr } = await db
    .from("interview_sessions")
    .insert({
      user_id: user.id,
      preparation_id: parsed.data.preparationId ?? null,
      job_id: jobId,
      title: sessionTitle,
      company_name: companyName,
      job_title: jobTitle,
      interview_type: parsed.data.interviewType,
      difficulty: parsed.data.difficulty,
      mode: safeMode,
      duration_minutes: cappedDuration,
      question_count: chosenTemplates.length,
      current_index: 0,
      status: "active",
      focus_weaknesses: focusWeaknesses,
    })
    .select("*")
    .single();

  if (sessErr || !sessionRow) {
    return NextResponse.json(
      { error: sessErr?.message || "Could not create interview session" },
      { status: 500 }
    );
  }

  const questionPayload = chosenTemplates.map((q, idx) => ({
    user_id: user.id,
    preparation_id: null,
    session_id: sessionRow.id,
    order_index: idx,
    category: q.category,
    difficulty: parsed.data.difficulty,
    question_text: q.question_text,
    skill_evaluated: q.skill_evaluated,
    why_it_matters: q.why_it_matters,
    suggested_structure: q.suggested_structure,
    relevant_resume_experience: q.relevant_resume_experience,
    sample_answer: q.sample_answer,
    needs_user_context: q.needs_user_context,
    context_prompt: q.context_prompt,
    saved_for_practice: false,
  }));

  const { data: insertedQuestions, error: qErr } = await db
    .from("interview_questions")
    .insert(questionPayload)
    .select("*")
    .order("order_index", { ascending: true });

  if (qErr) {
    return NextResponse.json({ error: qErr.message }, { status: 500 });
  }

  await writeAuditLog({
    userId: user.id,
    action: "interview.session_started",
    resourceType: "interview_session",
    resourceId: sessionRow.id,
    metadata: {
      companyName,
      jobTitle,
      mode: safeMode,
      difficulty: parsed.data.difficulty,
      questionCount: insertedQuestions?.length || 0,
    },
  });

  return NextResponse.json({
    success: true,
    session: sessionRow,
    questions: insertedQuestions || [],
  });
}
