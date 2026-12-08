import { callAiJson } from "@/lib/ai/router";
import type {
  InterviewEvaluationRecord,
  InterviewQuestionRecord,
  StarAnalysisResult,
  StructuredResume,
} from "@/types/database";
import {
  AnswerEvaluationAiSchema,
  type EvaluationWeights,
  PRACTICE_DISCLAIMER,
  getCategoryEvaluationWeights,
} from "./types";

const STAR_CATEGORIES = new Set(["behavioral", "leadership", "situational", "experience"]);

export function analyzeStarComponents(params: {
  answerText: string;
  category: string;
  resume: StructuredResume | null;
  aiStar?: {
    situation_present: boolean;
    task_present: boolean;
    action_present: boolean;
    result_present: boolean;
    feedback?: string;
    improved_star_example?: string;
  };
}): StarAnalysisResult {
  const applicable = STAR_CATEGORIES.has(params.category);
  if (!applicable) {
    return {
      applicable: false,
      situation_present: false,
      task_present: false,
      action_present: false,
      result_present: false,
      missing_components: [],
      feedback: "STAR analysis is optional for non-behavioral questions.",
      improved_star_example: "",
    };
  }

  const lower = params.answerText.toLowerCase();
  const heurSituation =
    /\b(when|during|while|at\s+[a-z]|in my (role|project|internship)|situation|background|context|facing)\b/i.test(
      lower
    );
  const heurTask =
    /\b(needed to|responsible for|goal was|task was|my task|my goal|tasked with|objective|had to|challenge was|assigned)\b/i.test(
      lower
    );
  const heurAction =
    /\b(i built|i created|i led|i implemented|i designed|i analyzed|i resolved|i refactored|i coordinated|i tested|i decided|i worked)\b/i.test(
      lower
    );
  const heurResult =
    /\b(result|outcome|impact|reduced|improved|increased|saved|shipped|resolved|achieved|by\s+\d+%|\d+\s*(ms|hours|days|users|clients))\b/i.test(
      lower
    );

  const situation_present = params.aiStar?.situation_present ?? heurSituation;
  const task_present = params.aiStar?.task_present ?? heurTask;
  const action_present = params.aiStar?.action_present ?? heurAction;
  const result_present = params.aiStar?.result_present ?? heurResult;

  const missing: Array<"Situation" | "Task" | "Action" | "Result"> = [];
  if (!situation_present) missing.push("Situation");
  if (!task_present) missing.push("Task");
  if (!action_present) missing.push("Action");
  if (!result_present) missing.push("Result");

  const realExp = params.resume?.experience?.[0]
    ? `${params.resume.experience[0].role} at ${params.resume.experience[0].company}`
    : params.resume?.projects?.[0]
      ? `project "${params.resume.projects[0].name}"`
      : "a real project or role from your background";

  const fallbackExample = [
    `Situation: While working on ${realExp}, describe the concrete technical or team constraint you faced.`,
    `Task: Clarify your specific responsibility and deadline or quality target.`,
    `Action: Detail the 2-3 exact steps you took personally (using skills like ${(params.resume?.skills || []).slice(0, 3).join(", ") || "your core skills"}).`,
    `Result: Close with the concrete outcome or lesson verified after completing the work.`,
  ].join("\n");

  const feedback =
    params.aiStar?.feedback ||
    (missing.length === 0
      ? "Strong STAR structure covering Situation, Task, Action, and Result."
      : `Your behavioral answer is missing: ${missing.join(", ")}. Adding explicit action verbs ("I built/resolved...") and a concrete result strengthens clarity.`);

  return {
    applicable: true,
    situation_present,
    task_present,
    action_present,
    result_present,
    missing_components: missing,
    feedback,
    improved_star_example: params.aiStar?.improved_star_example || fallbackExample,
  };
}

function clampCriterion(raw: number, maxWeight: number): number {
  if (!Number.isFinite(raw)) return 0;
  return Math.max(0, Math.min(maxWeight, Math.round(raw)));
}

function deterministicEvaluate(params: {
  question: Pick<InterviewQuestionRecord, "question_text" | "category" | "skill_evaluated" | "suggested_structure" | "sample_answer">;
  answerText: string;
  weights: EvaluationWeights;
  resume: StructuredResume | null;
}) {
  const words = params.answerText
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const wordCount = words.length;
  const uniqueWords = new Set(words.map((w) => w.toLowerCase().replace(/[^a-z0-9]/g, "")));
  const lexicalDiversity = wordCount > 0 ? uniqueWords.size / wordCount : 0;

  // Anti-length-inflation check: do NOT reward empty length or repetitive padding
  const lower = params.answerText.toLowerCase();
  const skillTokens = params.question.skill_evaluated
    .toLowerCase()
    .split(/[^a-z0-9+#.]+/)
    .filter((t) => t.length >= 2);
  const qTokens = params.question.question_text
    .toLowerCase()
    .split(/[^a-z0-9+#.]+/)
    .filter((t) => t.length >= 4);

  const skillHits = skillTokens.filter((t) => lower.includes(t)).length;
  const qHits = qTokens.filter((t) => lower.includes(t)).length;

  let qualityFactor = 0.25;
  if (wordCount < 8) {
    qualityFactor = 0.2;
  } else if (lexicalDiversity < 0.35 && wordCount > 40) {
    // Penalize repetitive filler words
    qualityFactor = 0.3;
  } else {
    const topicalRatio = Math.min(
      1,
      (skillHits * 2 + qHits) / Math.max(2, skillTokens.length + 2)
    );
    const substantiveWindow = wordCount >= 25 && wordCount <= 260 ? 0.25 : wordCount >= 12 ? 0.15 : 0.05;
    qualityFactor = Math.min(0.92, 0.3 + topicalRatio * 0.4 + substantiveWindow);
  }

  const star = analyzeStarComponents({
    answerText: params.answerText,
    category: params.question.category,
    resume: params.resume,
  });

  const hasConcreteExample = /\b(for example|when i|built|deployed|implemented|reduced|improved|metric|\d+%)\b/i.test(
    lower
  );

  const category_scores = {
    relevance: clampCriterion(
      params.weights.relevance * (qHits > 0 || skillHits > 0 ? qualityFactor : Math.min(0.45, qualityFactor)),
      params.weights.relevance
    ),
    technical_accuracy: clampCriterion(
      params.weights.technical_accuracy * (skillHits > 0 ? qualityFactor : qualityFactor * 0.65),
      params.weights.technical_accuracy
    ),
    clarity: clampCriterion(
      params.weights.clarity * (lexicalDiversity >= 0.45 && wordCount >= 12 ? Math.min(0.9, qualityFactor + 0.1) : 0.4),
      params.weights.clarity
    ),
    communication: clampCriterion(
      params.weights.communication * (wordCount >= 15 ? Math.min(0.9, qualityFactor + 0.05) : 0.35),
      params.weights.communication
    ),
    structure: clampCriterion(
      params.weights.structure *
        (star.applicable
          ? Math.max(0.3, (4 - star.missing_components.length) / 4)
          : wordCount >= 20
            ? 0.72
            : 0.4),
      params.weights.structure
    ),
    practical_examples: clampCriterion(
      params.weights.practical_examples * (hasConcreteExample ? 0.85 : 0.3),
      params.weights.practical_examples
    ),
  };

  const strengths: string[] = [];
  const missing_points: string[] = [];
  const improvements: string[] = [];

  if (skillHits > 0) {
    strengths.push(`Addressed target competency (${params.question.skill_evaluated}) directly.`);
  } else {
    missing_points.push(`Explicit technical connection to ${params.question.skill_evaluated}.`);
  }
  if (hasConcreteExample) {
    strengths.push("Included concrete action verbs or practical grounding.");
  } else {
    missing_points.push("A specific example from your resume, projects, or coursework.");
    improvements.push("Anchor your explanation in one concrete project and measurable outcome.");
  }
  if (wordCount < 15) {
    improvements.push("Expand your answer briefly with context, key decisions, and outcome.");
  }
  if (star.applicable && star.missing_components.length > 0) {
    missing_points.push(`STAR components missing: ${star.missing_components.join(", ")}`);
    improvements.push(star.feedback);
  }

  return {
    category_scores,
    strengths: strengths.length ? strengths : ["Completed response on topic."],
    missing_points,
    improvements: improvements.length
      ? improvements
      : ["Tighten structure and end with a measurable takeaway."],
    suggested_structure: params.question.suggested_structure,
    improved_answer: params.question.sample_answer,
    next_skills: [params.question.skill_evaluated].filter(Boolean),
    star_analysis: star,
  };
}

export async function evaluateInterviewAnswer(params: {
  userId: string;
  question: Pick<
    InterviewQuestionRecord,
    | "id"
    | "question_text"
    | "category"
    | "difficulty"
    | "skill_evaluated"
    | "suggested_structure"
    | "sample_answer"
    | "relevant_resume_experience"
  >;
  answerText: string;
  resume: StructuredResume | null;
  language?: string;
  experienceLevel?: string;
}): Promise<Omit<InterviewEvaluationRecord, "id" | "user_id" | "session_id" | "question_id" | "answer_id" | "created_at">> {
  const weights = getCategoryEvaluationWeights(params.question.category);
  const isStarApplicable = STAR_CATEGORIES.has(params.question.category);
  const langLabel = params.language || "en";

  const aiRes = await callAiJson(
    {
      userId: params.userId,
      operation: "application_answers_interview_eval",
      temperature: 0.25,
      maxTokens: 1600,
      systemPrompt: `You are BENZWELL AI's objective Practice Interview Coach Evaluator.
Score the candidate's answer strictly up to the MAX WEIGHTS below:
- relevance: max ${weights.relevance}
- technical_accuracy: max ${weights.technical_accuracy}
- clarity: max ${weights.clarity}
- communication: max ${weights.communication}
- structure: max ${weights.structure}
- practical_examples: max ${weights.practical_examples}

CANDIDATE LEVEL: ${params.experienceLevel || "Intermediate"}
OUTPUT LANGUAGE CODE: ${langLabel} (Write strengths, missing_points, improvements, suggested_structure, improved_answer, next_skills, and star_analysis feedback strictly in this language!)

CRITICAL EVALUATION RULES:
1. Do NOT reward long rambling text without substance or missing key facts. Score off-topic or vague answers low.
2. NEVER invent degrees, employers, projects, or metrics in improved_answer or improved_star_example that are not in VERIFIED_RESUME.
3. For behavioral/situational/leadership/experience questions, populate star_analysis (situation_present, task_present, action_present, result_present, feedback, improved_star_example).`,
      userPrompt: `QUESTION (${params.question.category} | ${params.question.difficulty}):
${params.question.question_text}
SKILL EVALUATED: ${params.question.skill_evaluated}
SUGGESTED STRUCTURE: ${params.question.suggested_structure}

CANDIDATE ANSWER:
${params.answerText.slice(0, 4000)}

VERIFIED_RESUME_EXPERIENCE_SUMMARY:
${(params.resume?.experience || []).map((e) => `${e.role} @ ${e.company}`).join(", ") || "None listed"}
SKILLS: ${(params.resume?.skills || []).slice(0, 10).join(", ") || "None listed"}`,
    },
    AnswerEvaluationAiSchema
  );

  let evalBody = deterministicEvaluate({
    question: params.question,
    answerText: params.answerText,
    weights,
    resume: params.resume,
  });

  if (aiRes.ok && aiRes.data) {
    const d = aiRes.data;
    const category_scores = {
      relevance: clampCriterion(d.relevance, weights.relevance),
      technical_accuracy: clampCriterion(d.technical_accuracy, weights.technical_accuracy),
      clarity: clampCriterion(d.clarity, weights.clarity),
      communication: clampCriterion(d.communication, weights.communication),
      structure: clampCriterion(d.structure, weights.structure),
      practical_examples: clampCriterion(d.practical_examples, weights.practical_examples),
    };

    const star = isStarApplicable
      ? analyzeStarComponents({
          answerText: params.answerText,
          category: params.question.category,
          resume: params.resume,
          aiStar: d.star_analysis,
        })
      : evalBody.star_analysis;

    evalBody = {
      category_scores,
      strengths: d.strengths.length ? d.strengths.slice(0, 5) : evalBody.strengths,
      missing_points: d.missing_points.slice(0, 5),
      improvements: d.improvements.length ? d.improvements.slice(0, 5) : evalBody.improvements,
      suggested_structure: d.suggested_structure || params.question.suggested_structure,
      improved_answer: d.improved_answer || evalBody.improved_answer,
      next_skills: d.next_skills.length ? d.next_skills.slice(0, 5) : evalBody.next_skills,
      star_analysis: star,
    };
  }

  const total_score = Math.min(
    100,
    Math.max(
      0,
      evalBody.category_scores.relevance +
        evalBody.category_scores.technical_accuracy +
        evalBody.category_scores.clarity +
        evalBody.category_scores.communication +
        evalBody.category_scores.structure +
        evalBody.category_scores.practical_examples
    )
  );

  return {
    category: params.question.category,
    total_score,
    category_scores: evalBody.category_scores,
    max_weights: weights,
    strengths: evalBody.strengths,
    missing_points: evalBody.missing_points,
    improvements: evalBody.improvements,
    suggested_structure: evalBody.suggested_structure,
    improved_answer: evalBody.improved_answer,
    next_skills: evalBody.next_skills,
    star_analysis: evalBody.star_analysis,
    disclaimer: PRACTICE_DISCLAIMER,
  };
}
