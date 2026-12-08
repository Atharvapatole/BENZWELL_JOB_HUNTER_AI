import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { decryptSecret } from "@/lib/crypto";
import type {
  InterviewDifficulty,
  InterviewQuestionCategory,
  SuperadminInterviewConfig,
} from "@/types/database";

export const INTERVIEW_DIFFICULTIES: readonly InterviewDifficulty[] = [
  "Beginner",
  "Intermediate",
  "Advanced",
  "Expert",
] as const;

export const INTERVIEW_CATEGORIES: readonly InterviewQuestionCategory[] = [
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
] as const;

export const PRACTICE_DISCLAIMER =
  "Practice assessment only: this AI-generated score highlights strengths and areas to improve for practice and does not predict real hiring outcomes.";

export const DEFAULT_SUPERADMIN_INTERVIEW_CONFIG: SuperadminInterviewConfig = {
  enabled: true,
  auto_prep_enabled: true,
  default_question_count: 10,
  max_question_count: 35,
  max_session_duration_minutes: 60,
  voice_enabled: true,
  telegram_notifications_enabled: true,
  reminders_enabled: true,
  tts_provider: "browser_speech",
  stt_provider: "browser_speech",
  avatar_provider: "benzwell_live_2d",
  default_voice_female: "Natural Female Interviewer",
  default_voice_male: "Natural Male Interviewer",
  supported_languages: ["en", "hi", "mr", "es", "fr", "de", "pt", "ar", "ja", "zh", "bn", "ta", "te"],
  default_duration_minutes: 15,
  voice_rate: 1.0,
  voice_pitch: 1.0,
  preferred_ai_model: "",
};

export interface EvaluationWeights {
  relevance: number;
  technical_accuracy: number;
  clarity: number;
  communication: number;
  structure: number;
  practical_examples: number;
}

/**
 * Returns a 100-point rubric tailored to the question category.
 */
export function getCategoryEvaluationWeights(
  category: InterviewQuestionCategory | string
): EvaluationWeights {
  switch (category) {
    case "technical":
    case "problem_solving":
    case "role":
      return {
        relevance: 20,
        technical_accuracy: 35,
        clarity: 15,
        communication: 10,
        structure: 10,
        practical_examples: 10,
      };
    case "behavioral":
    case "leadership":
    case "experience":
    case "situational":
      return {
        relevance: 20,
        technical_accuracy: 10,
        clarity: 15,
        communication: 15,
        structure: 25,
        practical_examples: 15,
      };
    case "hr":
    case "communication":
    case "company":
      return {
        relevance: 25,
        technical_accuracy: 10,
        clarity: 20,
        communication: 20,
        structure: 15,
        practical_examples: 10,
      };
    default:
      return {
        relevance: 20,
        technical_accuracy: 25,
        clarity: 15,
        communication: 15,
        structure: 15,
        practical_examples: 10,
      };
  }
}

export async function loadSuperadminInterviewConfig(
  admin?: SupabaseClient | null
): Promise<SuperadminInterviewConfig> {
  if (!admin) return { ...DEFAULT_SUPERADMIN_INTERVIEW_CONFIG };
  try {
    const { data } = await admin
      .from("admin_settings")
      .select("setting_value")
      .eq("setting_key", "interview_coach_config")
      .maybeSingle();
    const raw = (data?.setting_value as Record<string, unknown> | undefined) || {};
    const validTts = ["browser_speech", "elevenlabs", "openai_tts", "custom_tts"];
    const validStt = ["browser_speech", "groq_whisper", "openai_whisper"];
    const validAvatar = ["benzwell_live_2d", "heygen_streaming", "d_id_stream", "custom_avatar"];

    return {
      enabled: raw.enabled !== false,
      auto_prep_enabled: raw.auto_prep_enabled !== false,
      default_question_count: Math.min(
        35,
        Math.max(3, Number(raw.default_question_count) || DEFAULT_SUPERADMIN_INTERVIEW_CONFIG.default_question_count)
      ),
      max_question_count: Math.min(
        50,
        Math.max(5, Number(raw.max_question_count) || DEFAULT_SUPERADMIN_INTERVIEW_CONFIG.max_question_count)
      ),
      max_session_duration_minutes: Math.min(
        120,
        Math.max(10, Number(raw.max_session_duration_minutes) || DEFAULT_SUPERADMIN_INTERVIEW_CONFIG.max_session_duration_minutes)
      ),
      voice_enabled: raw.voice_enabled !== false,
      telegram_notifications_enabled: raw.telegram_notifications_enabled !== false,
      reminders_enabled: raw.reminders_enabled !== false,
      tts_provider: validTts.includes(String(raw.tts_provider))
        ? (raw.tts_provider as SuperadminInterviewConfig["tts_provider"])
        : DEFAULT_SUPERADMIN_INTERVIEW_CONFIG.tts_provider,
      stt_provider: validStt.includes(String(raw.stt_provider))
        ? (raw.stt_provider as SuperadminInterviewConfig["stt_provider"])
        : DEFAULT_SUPERADMIN_INTERVIEW_CONFIG.stt_provider,
      avatar_provider: validAvatar.includes(String(raw.avatar_provider))
        ? (raw.avatar_provider as SuperadminInterviewConfig["avatar_provider"])
        : DEFAULT_SUPERADMIN_INTERVIEW_CONFIG.avatar_provider,
      default_voice_female:
        typeof raw.default_voice_female === "string" && raw.default_voice_female.trim()
          ? raw.default_voice_female.trim()
          : DEFAULT_SUPERADMIN_INTERVIEW_CONFIG.default_voice_female,
      default_voice_male:
        typeof raw.default_voice_male === "string" && raw.default_voice_male.trim()
          ? raw.default_voice_male.trim()
          : DEFAULT_SUPERADMIN_INTERVIEW_CONFIG.default_voice_male,
      supported_languages: Array.isArray(raw.supported_languages) && raw.supported_languages.length > 0
        ? (raw.supported_languages as unknown[]).map((x) => String(x)).filter(Boolean)
        : DEFAULT_SUPERADMIN_INTERVIEW_CONFIG.supported_languages,
      default_duration_minutes: Math.min(
        60,
        Math.max(5, Number(raw.default_duration_minutes) || 15)
      ),
      voice_rate: Math.min(1.5, Math.max(0.7, Number(raw.voice_rate) || 1.0)),
      voice_pitch: Math.min(1.4, Math.max(0.7, Number(raw.voice_pitch) || 1.0)),
      preferred_ai_model:
        typeof raw.preferred_ai_model === "string" ? raw.preferred_ai_model.trim() : "",
    };
  } catch {
    return { ...DEFAULT_SUPERADMIN_INTERVIEW_CONFIG };
  }
}

export const GeneratedQuestionsEnvelopeSchema = z.object({
  questions: z
    .array(
      z.object({
        category: z.enum([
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
        ]),
        question_text: z.string().min(8),
        skill_evaluated: z.string().min(2),
        why_it_matters: z.string().min(5),
        suggested_structure: z.string().min(5),
        relevant_resume_experience: z.string().default(""),
        sample_answer: z.string().min(10),
        needs_user_context: z.boolean().default(false),
        context_prompt: z.string().nullable().optional(),
      })
    )
    .min(1),
});

export const AnswerEvaluationAiSchema = z.object({
  relevance: z.number().min(0).max(35),
  technical_accuracy: z.number().min(0).max(40),
  clarity: z.number().min(0).max(30),
  communication: z.number().min(0).max(30),
  structure: z.number().min(0).max(30),
  practical_examples: z.number().min(0).max(25),
  strengths: z.array(z.string()).default([]),
  missing_points: z.array(z.string()).default([]),
  improvements: z.array(z.string()).default([]),
  suggested_structure: z.string().default(""),
  improved_answer: z.string().default(""),
  next_skills: z.array(z.string()).default([]),
  star_analysis: z
    .object({
      situation_present: z.boolean(),
      task_present: z.boolean(),
      action_present: z.boolean(),
      result_present: z.boolean(),
      feedback: z.string().default(""),
      improved_star_example: z.string().default(""),
    })
    .optional(),
});

export interface InterviewVoiceSecrets {
  tts_api_key: string;
  stt_api_key: string;
  avatar_api_key: string;
  custom_tts_endpoint: string;
  custom_avatar_endpoint: string;
}

export function maskSecretValue(secret?: string | null): { configured: boolean; masked: string } {
  const clean = (secret || "").trim();
  if (!clean) return { configured: false, masked: "" };
  if (clean.length <= 8) return { configured: true, masked: "••••••••" };
  return { configured: true, masked: `${clean.slice(0, 4)}••••${clean.slice(-4)}` };
}

export async function loadInterviewVoiceSecrets(
  admin?: SupabaseClient | null
): Promise<InterviewVoiceSecrets> {
  const empty: InterviewVoiceSecrets = {
    tts_api_key: "",
    stt_api_key: "",
    avatar_api_key: "",
    custom_tts_endpoint: "",
    custom_avatar_endpoint: "",
  };
  if (!admin) return empty;
  try {
    const { data } = await admin
      .from("admin_settings")
      .select("setting_value")
      .eq("setting_key", "interview_voice_secrets")
      .maybeSingle();
    const raw = (data?.setting_value as Record<string, unknown> | undefined) || {};
    const decode = (v: unknown) => {
      if (typeof v !== "string" || !v) return "";
      try {
        return decryptSecret(v);
      } catch {
        return "";
      }
    };
    return {
      tts_api_key: decode(raw.tts_api_key),
      stt_api_key: decode(raw.stt_api_key),
      avatar_api_key: decode(raw.avatar_api_key),
      custom_tts_endpoint: typeof raw.custom_tts_endpoint === "string" ? raw.custom_tts_endpoint : "",
      custom_avatar_endpoint:
        typeof raw.custom_avatar_endpoint === "string" ? raw.custom_avatar_endpoint : "",
    };
  } catch {
    return empty;
  }
}
