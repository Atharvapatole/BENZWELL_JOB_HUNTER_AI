import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import type {
  InterviewEvaluationRecord,
  InterviewProgressRecord,
  InterviewQuestionRecord,
  InterviewSessionRecord,
} from "@/types/database";

const TECHNICAL_CATEGORIES = new Set(["technical", "problem_solving", "role"]);
const COMMUNICATION_CATEGORIES = new Set(["communication", "hr", "company"]);
const BEHAVIORAL_CATEGORIES = new Set(["behavioral", "leadership", "experience", "situational"]);

function avg(nums: number[]): number {
  if (nums.length === 0) return 0;
  return Math.round(nums.reduce((a, b) => a + b, 0) / nums.length);
}

function normalizePhrase(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function topFrequentStrings(items: string[], maxItems = 6): string[] {
  const counts = new Map<string, { display: string; count: number }>();
  for (const raw of items) {
    const clean = normalizePhrase(raw);
    if (clean.length < 3) continue;
    const key = clean.toLowerCase();
    const prev = counts.get(key);
    if (prev) {
      prev.count += 1;
    } else {
      counts.set(key, { display: clean, count: 1 });
    }
  }
  return Array.from(counts.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, maxItems)
    .map((entry) => entry.display);
}

export function computeInterviewProgressSnapshot(input: {
  sessions: Array<
    Pick<
      InterviewSessionRecord,
      "id" | "title" | "status" | "overall_score" | "technical_score" | "communication_score" | "behavioral_score" | "completed_at" | "created_at"
    >
  >;
  evaluations: Array<
    Pick<
      InterviewEvaluationRecord,
      "question_id" | "category" | "total_score" | "missing_points" | "improvements" | "next_skills" | "star_analysis"
    >
  >;
  questions?: Array<Pick<InterviewQuestionRecord, "id" | "skill_evaluated" | "category">>;
}): Omit<InterviewProgressRecord, "id" | "user_id" | "updated_at"> {
  const completed = input.sessions
    .filter((s) => s.status === "completed")
    .sort((a, b) => {
      const da = a.completed_at || a.created_at || "";
      const db = b.completed_at || b.created_at || "";
      return da.localeCompare(db);
    });

  const questionSkillMap = new Map<string, string>();
  for (const q of input.questions || []) {
    if (q.id && q.skill_evaluated) {
      questionSkillMap.set(q.id, q.skill_evaluated);
    }
  }

  const evalScores = input.evaluations.map((e) => Number(e.total_score || 0));
  const sessionOverallScores = completed
    .map((s) => s.overall_score)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));

  const average_score =
    sessionOverallScores.length > 0 ? avg(sessionOverallScores) : avg(evalScores);

  const techEvalScores = input.evaluations
    .filter((e) => TECHNICAL_CATEGORIES.has(e.category))
    .map((e) => Number(e.total_score || 0));
  const commEvalScores = input.evaluations
    .filter((e) => COMMUNICATION_CATEGORIES.has(e.category))
    .map((e) => Number(e.total_score || 0));
  const behEvalScores = input.evaluations
    .filter((e) => BEHAVIORAL_CATEGORIES.has(e.category))
    .map((e) => Number(e.total_score || 0));

  const technical_score =
    techEvalScores.length > 0
      ? avg(techEvalScores)
      : avg(
          completed
            .map((s) => s.technical_score)
            .filter((v): v is number => typeof v === "number")
        );
  const communication_score =
    commEvalScores.length > 0
      ? avg(commEvalScores)
      : avg(
          completed
            .map((s) => s.communication_score)
            .filter((v): v is number => typeof v === "number")
        );
  const behavioral_score =
    behEvalScores.length > 0
      ? avg(behEvalScores)
      : avg(
          completed
            .map((s) => s.behavioral_score)
            .filter((v): v is number => typeof v === "number")
        );

  const weakSkillCandidates: string[] = [];
  const mistakeCandidates: string[] = [];

  for (const ev of input.evaluations) {
    for (const skill of ev.next_skills || []) {
      weakSkillCandidates.push(skill);
    }
    if (Number(ev.total_score || 0) < 70) {
      const qSkill = questionSkillMap.get(ev.question_id);
      if (qSkill) weakSkillCandidates.push(qSkill);
    }
    for (const mp of ev.missing_points || []) {
      mistakeCandidates.push(mp);
    }
    if (ev.missing_points?.length === 0) {
      for (const imp of ev.improvements || []) {
        mistakeCandidates.push(imp);
      }
    }
    if (ev.star_analysis?.applicable && ev.star_analysis.missing_components.length > 0) {
      mistakeCandidates.push(
        `Missing STAR component(s): ${ev.star_analysis.missing_components.join(", ")}`
      );
    }
  }

  const weak_skills = topFrequentStrings(weakSkillCandidates, 6);
  const recurring_mistakes = topFrequentStrings(mistakeCandidates, 6);

  const recommended_topics: Array<{ topic: string; reason: string; exercise: string }> = [];
  for (const skill of weak_skills.slice(0, 4)) {
    recommended_topics.push({
      topic: skill,
      reason: "Identified across recent evaluation scores and missing rubric points.",
      exercise: `Run a focused 5-question practice round targeting "${skill}" with concrete project metrics.`,
    });
  }

  if (recommended_topics.length === 0 && behavioral_score > 0 && behavioral_score < 75) {
    recommended_topics.push({
      topic: "STAR Behavioral Storytelling",
      reason: `Current behavioral average is ${behavioral_score}/100.`,
      exercise: "Outline 3 past projects in Situation-Task-Action-Result bullets with measurable outcomes.",
    });
  }

  if (recommended_topics.length === 0 && technical_score > 0 && technical_score < 75) {
    recommended_topics.push({
      topic: "Technical Architecture & Tradeoffs",
      reason: `Current technical average is ${technical_score}/100.`,
      exercise: "Practice explaining system choices, failure modes, and tradeoffs in under 2 minutes.",
    });
  }

  const score_history = completed.slice(-15).map((s) => ({
    date: (s.completed_at || s.created_at || new Date().toISOString()).slice(0, 10),
    sessionId: s.id,
    title: s.title,
    score: typeof s.overall_score === "number" ? s.overall_score : 0,
  }));

  const lastSession = completed.length > 0 ? completed[completed.length - 1] : null;

  return {
    completed_sessions: completed.length,
    average_score,
    technical_score,
    communication_score,
    behavioral_score,
    weak_skills,
    recurring_mistakes,
    recommended_topics,
    score_history,
    last_session_id: lastSession?.id ?? null,
  };
}

export async function recomputeInterviewProgress(params: {
  admin?: SupabaseClient;
  userId: string;
  lastSessionId?: string | null;
}): Promise<InterviewProgressRecord | null> {
  const admin = params.admin ?? getSupabaseAdminClient();
  if (!admin) return null;

  const [{ data: sessions }, { data: evaluations }, { data: questions }] = await Promise.all([
    admin
      .from("interview_sessions")
      .select(
        "id, title, status, overall_score, technical_score, communication_score, behavioral_score, completed_at, created_at"
      )
      .eq("user_id", params.userId)
      .order("created_at", { ascending: true }),
    admin
      .from("interview_evaluations")
      .select("question_id, category, total_score, missing_points, improvements, next_skills, star_analysis")
      .eq("user_id", params.userId)
      .order("created_at", { ascending: false })
      .limit(100),
    admin
      .from("interview_questions")
      .select("id, skill_evaluated, category")
      .eq("user_id", params.userId)
      .limit(200),
  ]);

  const snapshot = computeInterviewProgressSnapshot({
    sessions: (sessions || []) as Array<
      Pick<
        InterviewSessionRecord,
        "id" | "title" | "status" | "overall_score" | "technical_score" | "communication_score" | "behavioral_score" | "completed_at" | "created_at"
      >
    >,
    evaluations: (evaluations || []) as Array<
      Pick<
        InterviewEvaluationRecord,
        "question_id" | "category" | "total_score" | "missing_points" | "improvements" | "next_skills" | "star_analysis"
      >
    >,
    questions: (questions || []) as Array<
      Pick<InterviewQuestionRecord, "id" | "skill_evaluated" | "category">
    >,
  });

  const payload = {
    user_id: params.userId,
    ...snapshot,
    last_session_id: params.lastSessionId || snapshot.last_session_id,
    updated_at: new Date().toISOString(),
  };

  const { data: upserted } = await admin
    .from("interview_progress")
    .upsert(payload, { onConflict: "user_id" })
    .select("*")
    .maybeSingle();

  return (upserted as InterviewProgressRecord | null) ?? null;
}
