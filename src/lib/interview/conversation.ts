import { z } from "zod";
import { callAiJson } from "@/lib/ai/router";
import { getLanguageSpec } from "@/lib/interview/languages";
import type {
  CoachGender,
  ConversationTurn,
  ExperienceLevel,
  InterviewEvaluationRecord,
  InterviewQuestionCategory,
  InterviewQuestionRecord,
  SetupDifficulty,
  SetupInterviewType,
  StructuredResume,
} from "@/types/database";

const ConversationalTurnAiSchema = z.object({
  action: z.enum(["warmup_intro", "follow_up", "next_question", "complete"]),
  acknowledgement: z.string().min(2).max(400),
  coach_utterance: z.string().min(8).max(1600),
  question_category: z
    .enum([
      "hr",
      "technical",
      "behavioral",
      "situational",
      "company",
      "role",
      "experience",
      "problem_solving",
      "communication",
      "leadership",
    ])
    .default("technical"),
  skill_evaluated: z.string().default("Role Competency"),
  adapted_difficulty: z.enum(["Beginner", "Intermediate", "Advanced", "Expert"]).default("Intermediate"),
  interview_stage: z.enum(["greeting", "warmup", "core", "followup", "closing", "completed"]).default("core"),
  ideal_outline_private: z.string().default(""),
});

const FinalReportNarrativeSchema = z.object({
  strengths: z.array(z.string()).default([]),
  weaknesses: z.array(z.string()).default([]),
  practice_plan: z.array(z.string()).default([]),
  overall_summary: z.string().default(""),
});

export function getCoachDisplayName(
  language: string,
  coachGender: CoachGender
): string {
  const spec = getLanguageSpec(language);
  return coachGender === "female" ? spec.coachNameFemale : spec.coachNameMale;
}

export function buildOpeningCoachTurn(params: {
  language: string;
  coachGender: CoachGender;
  jobTitle: string;
  companyName?: string;
}): ConversationTurn {
  const spec = getLanguageSpec(params.language);
  const coachName = getCoachDisplayName(params.language, params.coachGender);
  const text = spec.greetingTemplate({
    coachName,
    role: params.jobTitle,
    company: params.companyName,
  });

  return {
    id: `turn-open-${Date.now()}`,
    role: "coach",
    text,
    language: spec.code,
    stage: "greeting",
    questionNumber: 0,
    isFollowUp: false,
    timestamp: new Date().toISOString(),
  };
}

function mapSetupCategoryToQuestionCategory(
  setupType: SetupInterviewType,
  qIndex: number
): InterviewQuestionCategory {
  if (setupType === "HR") return "hr";
  if (setupType === "Technical") return qIndex % 2 === 0 ? "technical" : "problem_solving";
  if (setupType === "Behavioral") return qIndex % 2 === 0 ? "behavioral" : "leadership";
  if (setupType === "Managerial") return qIndex % 2 === 0 ? "leadership" : "situational";
  const cycle: InterviewQuestionCategory[] = [
    "experience",
    "technical",
    "behavioral",
    "problem_solving",
    "situational",
    "communication",
  ];
  return cycle[qIndex % cycle.length];
}

export async function generateNextConversationalTurn(params: {
  userId: string;
  coachGender: CoachGender;
  language: string;
  jobTitle: string;
  companyName?: string;
  setupInterviewType: SetupInterviewType;
  customTopic?: string | null;
  experienceLevel: ExperienceLevel;
  setupDifficulty: SetupDifficulty;
  durationMinutes: number;
  elapsedMinutes: number;
  currentQuestionNumber: number;
  maxQuestions: number;
  interviewStage: string;
  history: ConversationTurn[];
  latestUserAnswer: string;
  resume: StructuredResume | null;
  preferredModel?: string;
}): Promise<{
  action: "warmup_intro" | "follow_up" | "next_question" | "complete";
  coachText: string;
  questionCategory: InterviewQuestionCategory;
  skillEvaluated: string;
  adaptedDifficulty: "Beginner" | "Intermediate" | "Advanced" | "Expert";
  nextStage: "greeting" | "warmup" | "core" | "followup" | "closing" | "completed";
  nextQuestionNumber: number;
  idealOutlinePrivate: string;
  usedAi: boolean;
  providerError?: string;
}> {
  const spec = getLanguageSpec(params.language);
  const coachName = getCoachDisplayName(params.language, params.coachGender);

  // Guard closing condition by time OR question budget cleanly
  const shouldWrapUp =
    params.currentQuestionNumber >= params.maxQuestions ||
    params.elapsedMinutes >= Math.max(2, params.durationMinutes - 0.5);

  if (shouldWrapUp && params.interviewStage !== "greeting") {
    return {
      action: "complete",
      coachText: spec.closingTemplate({ role: params.jobTitle }),
      questionCategory: mapSetupCategoryToQuestionCategory(
        params.setupInterviewType,
        params.currentQuestionNumber
      ),
      skillEvaluated: "Overall Readiness",
      adaptedDifficulty: "Intermediate",
      nextStage: "completed",
      nextQuestionNumber: params.currentQuestionNumber,
      idealOutlinePrivate: "",
      usedAi: false,
    };
  }

  const resumeBrief = params.resume
    ? [
        `Skills: ${(params.resume.skills || []).slice(0, 12).join(", ") || "None"}`,
        `Experience: ${(params.resume.experience || []).slice(0, 3).map((e) => `${e.role} @ ${e.company}`).join("; ") || "Fresher / none listed"}`,
        `Projects: ${(params.resume.projects || []).slice(0, 3).map((p) => p.name).join(", ") || "None"}`,
        `Education: ${(params.resume.education || []).slice(0, 2).map((ed) => `${ed.degree} (${ed.institution})`).join(", ") || "None"}`,
      ].join("\n")
    : "No resume uploaded yet; tailor to role and prompt candidate for real background examples.";

  const recentDialogue = params.history
    .slice(-8)
    .map((t) => `[${t.role.toUpperCase()} | stage=${t.stage}]: ${t.text}`)
    .join("\n");

  const preferredProvider =
    params.preferredModel === "openrouter" ||
    params.preferredModel === "groq" ||
    params.preferredModel === "gemini"
      ? params.preferredModel
      : undefined;

  const aiRes = await callAiJson(
    {
      userId: params.userId,
      operation: "interview_conversation_answer",
      temperature: 0.45,
      maxTokens: 900,
      preferredProvider,
      systemPrompt: `You are ${coachName}, a realistic, warm, rigorous live human AI Interviewer conducting a face-to-face virtual interview.
MANDATORY LANGUAGE RULE:
- Conduct the ENTIRE response strictly in ${spec.label} (${spec.nativeLabel} / ${spec.bcp47}).
- NEVER revert to English unless English (${spec.code}) was selected.

INTERVIEW CONTEXT:
- Target Role: ${params.jobTitle}${params.companyName ? ` at ${params.companyName}` : ""}
- Interview Type: ${params.setupInterviewType}${params.customTopic ? ` (Focus: ${params.customTopic})` : ""}
- Experience Level: ${params.experienceLevel}
- Base Difficulty: ${params.setupDifficulty}
- Progress: Question ${params.currentQuestionNumber} of ${params.maxQuestions}, Stage=${params.interviewStage}, Elapsed=${params.elapsedMinutes.toFixed(1)}/${params.durationMinutes} min.

BEHAVIOR RULES:
1. Never give away ideal sample answers during the interview! Act like a real human interviewer, not a Q&A bot.
2. Ask strictly ONE concise, spoken-friendly question or follow-up per turn (natural pacing, no bullet lists or markdown formatting in coach_utterance).
3. If Stage is "greeting", respond warmly to how the candidate is doing and transition to "warmup_intro" (ask them to briefly introduce themselves and relevant skills).
4. If the candidate's answer was very brief (<18 words), vague, or left an important thread open, use action="follow_up" to ask a focused clarifying follow-up before moving on. Do NOT repeat prior questions.
5. Otherwise use action="next_question" and increase or adapt complexity appropriately for ${params.experienceLevel} and ${params.setupDifficulty}.
6. Put private evaluator rubric notes in ideal_outline_private (never spoken aloud).`,
      userPrompt: `CANDIDATE VERIFIED RESUME CONTEXT:
${resumeBrief}

RECENT INTERVIEW TRANSCRIPT:
${recentDialogue}

LATEST CANDIDATE RESPONSE:
${params.latestUserAnswer.slice(0, 3000)}`,
    },
    ConversationalTurnAiSchema
  );

  if (aiRes.ok && aiRes.data) {
    const d = aiRes.data;
    const isFollow = d.action === "follow_up";
    const isWarmup = d.action === "warmup_intro" || params.interviewStage === "greeting";
    const spokenText = `${d.acknowledgement} ${d.coach_utterance}`.replace(/\s+/g, " ").trim();
    const nextQNum = isFollow
      ? Math.max(1, params.currentQuestionNumber)
      : params.currentQuestionNumber + 1;

    return {
      action: d.action === "complete" ? "complete" : isFollow ? "follow_up" : isWarmup ? "warmup_intro" : "next_question",
      coachText: spokenText,
      questionCategory: d.question_category,
      skillEvaluated: d.skill_evaluated || params.jobTitle,
      adaptedDifficulty: d.adapted_difficulty,
      nextStage: d.action === "complete" ? "completed" : isFollow ? "followup" : isWarmup ? "warmup" : "core",
      nextQuestionNumber: nextQNum,
      idealOutlinePrivate: d.ideal_outline_private,
      usedAi: true,
    };
  }

  // Deterministic multilingual fallback when all AI providers fail or quota exhausted
  if (params.interviewStage === "greeting") {
    return {
      action: "warmup_intro",
      coachText: spec.introPromptTemplate(),
      questionCategory: "communication",
      skillEvaluated: "Self-Introduction & Clarity",
      adaptedDifficulty: "Intermediate",
      nextStage: "warmup",
      nextQuestionNumber: 1,
      idealOutlinePrivate: "Clear role-aligned career summary and primary skills.",
      usedAi: false,
      providerError: aiRes.error,
    };
  }

  const wordCount = params.latestUserAnswer.trim().split(/\s+/).filter(Boolean).length;
  if (wordCount > 0 && wordCount < 14 && params.interviewStage !== "followup") {
    const briefFollowUp =
      spec.code === "hi"
        ? "क्या आप इस पर थोड़ा विस्तार से बता सकते हैं—आपने कौन से ठोस कदम उठाए और क्या परिणाम मिला?"
        : spec.code === "mr"
          ? "कृपया याबद्दल थोडे सविस्तर सांगाल का—तुम्ही नेमकी कोणती कृती केली आणि त्याचा परिणाम काय झाला?"
          : `Could you expand slightly on that point for the ${params.jobTitle} context—what specific action did you take and what was the outcome?`;
    return {
      action: "follow_up",
      coachText: briefFollowUp,
      questionCategory: "experience",
      skillEvaluated: "Depth & Concrete Examples",
      adaptedDifficulty: "Intermediate",
      nextStage: "followup",
      nextQuestionNumber: Math.max(1, params.currentQuestionNumber),
      idealOutlinePrivate: "Specific action taken and verifiable result.",
      usedAi: false,
      providerError: aiRes.error,
    };
  }

  const fallbackIdx = params.currentQuestionNumber % spec.fallbackQuestions.length;
  const skillHint = params.resume?.skills?.[params.currentQuestionNumber % Math.max(1, params.resume?.skills?.length || 1)];
  let qText = spec.fallbackQuestions[fallbackIdx];
  if (spec.code === "en" && skillHint) {
    qText = `Focusing on ${skillHint} for the ${params.jobTitle} role: ${qText}`;
  }

  return {
    action: "next_question",
    coachText: qText,
    questionCategory: mapSetupCategoryToQuestionCategory(
      params.setupInterviewType,
      params.currentQuestionNumber
    ),
    skillEvaluated: skillHint || params.jobTitle,
    adaptedDifficulty:
      params.setupDifficulty === "Hard"
        ? "Advanced"
        : params.setupDifficulty === "Easy"
          ? "Beginner"
          : "Intermediate",
    nextStage: "core",
    nextQuestionNumber: params.currentQuestionNumber + 1,
    idealOutlinePrivate: `Demonstrate real hands-on problem solving in ${skillHint || params.jobTitle}.`,
    usedAi: false,
    providerError: aiRes.error,
  };
}

function avgNums(nums: number[]): number {
  if (nums.length === 0) return 0;
  return Math.round(nums.reduce((a, b) => a + b, 0) / nums.length);
}

/**
 * Generates an honest comprehensive 6-dimension interview feedback report strictly from collected answers & evaluations.
 */
export async function buildComprehensiveLiveReport(params: {
  userId: string;
  language: string;
  jobTitle: string;
  companyName?: string;
  experienceLevel: ExperienceLevel;
  questions: InterviewQuestionRecord[];
  evaluations: InterviewEvaluationRecord[];
}): Promise<{
  overall_score: number;
  technical_score: number;
  communication_score: number;
  behavioral_score: number;
  confidence_clarity_score: number;
  relevance_score: number;
  problem_solving_score: number;
  answered_count: number;
  strengths: string[];
  weaknesses: string[];
  questions_well_answered: Array<{ question: string; score: number }>;
  questions_needing_improvement: Array<{ question: string; score: number; missingPoints: string[] }>;
  suggested_better_answers: Array<{ question: string; suggestedAnswer: string }>;
  practice_plan: string[];
  overall_summary: string;
  insufficient_answers_note: string | null;
}> {
  const evals = params.evaluations;
  const qMap = new Map(params.questions.map((q) => [q.id, q]));

  if (evals.length === 0) {
    return {
      overall_score: 0,
      technical_score: 0,
      communication_score: 0,
      behavioral_score: 0,
      confidence_clarity_score: 0,
      relevance_score: 0,
      problem_solving_score: 0,
      answered_count: 0,
      strengths: [],
      weaknesses: [],
      questions_well_answered: [],
      questions_needing_improvement: [],
      suggested_better_answers: [],
      practice_plan: [
        "Complete at least 2–3 interview answers before ending the session so BENZWELL AI can score your responses accurately.",
      ],
      overall_summary:
        "No scored interview answers were submitted in this session, so scores remain 0 instead of being fabricated.",
      insufficient_answers_note:
        "Scores are never fabricated when no candidate responses have been recorded.",
    };
  }

  const normalizeMetric = (val: number, max: number) =>
    max > 0 ? Math.min(100, Math.round((val / max) * 100)) : 0;

  const overall_score = avgNums(evals.map((e) => e.total_score));
  const commVals = evals.map((e) => normalizeMetric(e.category_scores.communication, e.max_weights.communication));
  const clarityVals = evals.map((e) => normalizeMetric(e.category_scores.clarity, e.max_weights.clarity));
  const techVals = evals.map((e) => normalizeMetric(e.category_scores.technical_accuracy, e.max_weights.technical_accuracy));
  const relVals = evals.map((e) => normalizeMetric(e.category_scores.relevance, e.max_weights.relevance));
  const structVals = evals.map((e) => normalizeMetric(e.category_scores.structure, e.max_weights.structure));
  const exVals = evals.map((e) => normalizeMetric(e.category_scores.practical_examples, e.max_weights.practical_examples));

  const communication_score = avgNums(commVals);
  const technical_score = avgNums(techVals);
  const behavioral_score = avgNums([...structVals, ...exVals]);
  const confidence_clarity_score = avgNums(clarityVals);
  const relevance_score = avgNums(relVals);
  const problem_solving_score = avgNums(
    evals
      .filter((e) => ["technical", "problem_solving", "situational", "role"].includes(e.category))
      .map((e) => e.total_score)
  ) || overall_score;

  const questions_well_answered: Array<{ question: string; score: number }> = [];
  const questions_needing_improvement: Array<{ question: string; score: number; missingPoints: string[] }> = [];
  const suggested_better_answers: Array<{ question: string; suggestedAnswer: string }> = [];

  for (const ev of evals) {
    const qText = qMap.get(ev.question_id)?.question_text || "Interview Question";
    if (ev.total_score >= 70) {
      questions_well_answered.push({ question: qText, score: ev.total_score });
    } else {
      questions_needing_improvement.push({
        question: qText,
        score: ev.total_score,
        missingPoints: ev.missing_points || [],
      });
    }
    if (ev.improved_answer) {
      suggested_better_answers.push({ question: qText, suggestedAnswer: ev.improved_answer });
    }
  }

  let strengths = Array.from(new Set(evals.flatMap((e) => e.strengths || []))).slice(0, 6);
  let weaknesses = Array.from(new Set(evals.flatMap((e) => e.missing_points || e.improvements || []))).slice(0, 6);
  let practice_plan = Array.from(new Set(evals.flatMap((e) => e.next_skills || [])))
    .slice(0, 4)
    .map((skill) => `Drill "${skill}" with 1 concrete project example and measurable metrics.`);

  const spec = getLanguageSpec(params.language);
  const aiNarrative = await callAiJson(
    {
      userId: params.userId,
      operation: "interview_analysis_turn",
      temperature: 0.3,
      maxTokens: 700,
      systemPrompt: `Synthesize an accurate Interview Performance Summary strictly in ${spec.label} (${spec.bcp47}) based only on the scored evaluations provided. Never invent unanswered performance or claim guaranteed hiring.`,
      userPrompt: JSON.stringify({
        role: params.jobTitle,
        company: params.companyName,
        experienceLevel: params.experienceLevel,
        overall_score,
        communication_score,
        technical_score,
        confidence_clarity_score,
        relevance_score,
        problem_solving_score,
        strengths,
        weaknesses,
      }),
    },
    FinalReportNarrativeSchema
  ).catch(() => null);

  let overall_summary = `Completed ${evals.length} scored response(s) for ${params.jobTitle} (${params.experienceLevel}) with an overall practice score of ${overall_score}/100.`;
  if (aiNarrative?.ok && aiNarrative.data) {
    if (aiNarrative.data.strengths.length > 0) strengths = aiNarrative.data.strengths.slice(0, 6);
    if (aiNarrative.data.weaknesses.length > 0) weaknesses = aiNarrative.data.weaknesses.slice(0, 6);
    if (aiNarrative.data.practice_plan.length > 0) practice_plan = aiNarrative.data.practice_plan.slice(0, 6);
    if (aiNarrative.data.overall_summary) overall_summary = aiNarrative.data.overall_summary;
  }

  return {
    overall_score,
    technical_score,
    communication_score,
    behavioral_score,
    confidence_clarity_score,
    relevance_score,
    problem_solving_score,
    answered_count: evals.length,
    strengths,
    weaknesses,
    questions_well_answered,
    questions_needing_improvement,
    suggested_better_answers,
    practice_plan,
    overall_summary,
    insufficient_answers_note: null,
  };
}
