import fs from "fs";
import path from "path";
import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { encryptSecret } from "@/lib/crypto";
import {
  INTERVIEW_LANGUAGES,
  getLanguageSpec,
  pickBestSpeechVoice,
} from "@/lib/interview/languages";
import {
  buildComprehensiveLiveReport,
  buildOpeningCoachTurn,
  generateNextConversationalTurn,
  getCoachDisplayName,
} from "@/lib/interview/conversation";
import { generateInterviewReportPdfBuffer } from "@/lib/interview/pdf-report";
import {
  loadInterviewVoiceSecrets,
  loadSuperadminInterviewConfig,
  maskSecretValue,
} from "@/lib/interview/types";
import type { InterviewEvaluationRecord, InterviewQuestionRecord, InterviewSessionRecord } from "@/types/database";

describe("Live AI Avatar & Multilingual Voice Interview System", () => {
  beforeAll(() => {
    process.env.APP_ENCRYPTION_KEY =
      process.env.APP_ENCRYPTION_KEY || "test-live-coach-encryption-key-32ch";
  });

  it("1. Supports all 13 requested interview languages with distinct female & male greetings", () => {
    const expectedCodes = ["en", "hi", "mr", "es", "fr", "de", "pt", "ar", "ja", "zh", "bn", "ta", "te"];
    for (const code of expectedCodes) {
      const spec = getLanguageSpec(code);
      expect(spec.code).toBe(code);
      expect(spec.coachNameFemale).not.toBe(spec.coachNameMale);

      const femaleTurn = buildOpeningCoachTurn({
        language: code,
        coachGender: "female",
        jobTitle: "Backend Engineer",
        companyName: "Stripe",
      });
      const maleTurn = buildOpeningCoachTurn({
        language: code,
        coachGender: "male",
        jobTitle: "Backend Engineer",
        companyName: "Stripe",
      });

      expect(femaleTurn.role).toBe("coach");
      expect(femaleTurn.stage).toBe("greeting");
      expect(femaleTurn.text).toContain(getCoachDisplayName(code, "female"));
      expect(maleTurn.text).toContain(getCoachDisplayName(code, "male"));
      expect(femaleTurn.text).not.toBe(maleTurn.text);
    }

    expect(INTERVIEW_LANGUAGES.length).toBeGreaterThanOrEqual(13);
  });

  it("2. Matches language and gender-appropriate speech voices cleanly across English, Hindi, Marathi & Spanish", () => {
    const mockVoices = [
      { name: "Microsoft David - English (United States)", lang: "en-US" },
      { name: "Microsoft Jenny Natural - English (United States)", lang: "en-US" },
      { name: "Microsoft Madhur - Hindi (India)", lang: "hi-IN" },
      { name: "Microsoft Swara Natural - Hindi (India)", lang: "hi-IN" },
      { name: "Google Marathi Female", lang: "mr-IN" },
      { name: "Microsoft Aarohi - Marathi (India)", lang: "mr-IN" },
      { name: "Google español", lang: "es-ES" },
    ];

    const enFemale = pickBestSpeechVoice(mockVoices, "en", "female");
    expect(enFemale.voice?.name).toContain("Jenny");
    expect(enFemale.matchedLanguage).toBe(true);
    expect(enFemale.matchedGender).toBe(true);

    const enMale = pickBestSpeechVoice(mockVoices, "en", "male");
    expect(enMale.voice?.name).toContain("David");
    expect(enMale.matchedGender).toBe(true);

    const hiFemale = pickBestSpeechVoice(mockVoices, "hi", "female");
    expect(hiFemale.voice?.name).toContain("Swara");

    const hiMale = pickBestSpeechVoice(mockVoices, "hi", "male");
    expect(hiMale.voice?.name).toContain("Madhur");

    const mrVoice = pickBestSpeechVoice(mockVoices, "mr", "female");
    expect(mrVoice.voice?.lang).toBe("mr-IN");

    // When only gender-neutral voice exists for a language, recommends pitch adjustment cleanly
    const esMale = pickBestSpeechVoice(mockVoices, "es", "male");
    expect(esMale.voice?.lang).toBe("es-ES");
    expect(esMale.recommendedPitch).toBeLessThan(1.0);
  });

  it("3. Handles conversational flow: greeting -> intro -> contextual follow-up -> multilingual closing", async () => {
    // 1. Greeting response transitions cleanly to warm-up intro in Hindi
    const turn1 = await generateNextConversationalTurn({
      userId: "u1",
      coachGender: "female",
      language: "hi",
      jobTitle: "Full-Stack Developer",
      setupInterviewType: "Technical",
      experienceLevel: "Intermediate",
      setupDifficulty: "Medium",
      durationMinutes: 15,
      elapsedMinutes: 0.4,
      currentQuestionNumber: 0,
      maxQuestions: 6,
      interviewStage: "greeting",
      history: [],
      latestUserAnswer: "नमस्ते, मैं ठीक हूँ और तैयार हूँ।",
      resume: null,
    });
    expect(turn1.action).toBe("warmup_intro");
    expect(turn1.nextStage).toBe("warmup");
    expect(turn1.coachText).toContain("परिचय");

    // 2. Very brief answer triggers clarifying follow-up in Marathi
    const turn2 = await generateNextConversationalTurn({
      userId: "u1",
      coachGender: "male",
      language: "mr",
      jobTitle: "Backend Developer",
      setupInterviewType: "Behavioral",
      experienceLevel: "Entry-Level",
      setupDifficulty: "Easy",
      durationMinutes: 15,
      elapsedMinutes: 3,
      currentQuestionNumber: 2,
      maxQuestions: 6,
      interviewStage: "core",
      history: [],
      latestUserAnswer: "हो मी ते केले.",
      resume: null,
    });
    expect(turn2.action).toBe("follow_up");
    expect(turn2.nextStage).toBe("followup");
    expect(turn2.coachText.length).toBeGreaterThan(15);

    // 3. Reached duration threshold triggers polite closing in Spanish
    const turnEnd = await generateNextConversationalTurn({
      userId: "u1",
      coachGender: "female",
      language: "es",
      jobTitle: "Data Engineer",
      setupInterviewType: "General",
      experienceLevel: "Experienced",
      setupDifficulty: "Hard",
      durationMinutes: 10,
      elapsedMinutes: 9.8,
      currentQuestionNumber: 4,
      maxQuestions: 6,
      interviewStage: "core",
      history: [],
      latestUserAnswer: "Diseñé pipelines con Spark y Airflow reduciendo el tiempo de carga.",
      resume: null,
    });
    expect(turnEnd.action).toBe("complete");
    expect(turnEnd.nextStage).toBe("completed");
    expect(turnEnd.coachText).toContain("gracias");
  });

  it("4. Never fabricates scores when no answers were recorded and builds 6-dimension report from collected evaluations", async () => {
    const emptyReport = await buildComprehensiveLiveReport({
      userId: "u1",
      language: "en",
      jobTitle: "Backend Engineer",
      experienceLevel: "Intermediate",
      questions: [],
      evaluations: [],
    });
    expect(emptyReport.overall_score).toBe(0);
    expect(emptyReport.insufficient_answers_note).toBeTruthy();

    const qs = [
      { id: "q1", question_text: "Explain PostgreSQL indexing." } as InterviewQuestionRecord,
      { id: "q2", question_text: "Tell me about handling an outage." } as InterviewQuestionRecord,
    ];
    const evals: InterviewEvaluationRecord[] = [
      {
        id: "e1",
        user_id: "u1",
        session_id: "s1",
        question_id: "q1",
        answer_id: "a1",
        category: "technical",
        total_score: 85,
        category_scores: {
          relevance: 18,
          technical_accuracy: 30,
          clarity: 12,
          communication: 9,
          structure: 8,
          practical_examples: 8,
        },
        max_weights: {
          relevance: 20,
          technical_accuracy: 35,
          clarity: 15,
          communication: 10,
          structure: 10,
          practical_examples: 10,
        },
        strengths: ["Clear B-tree index explanation"],
        missing_points: [],
        improvements: [],
        suggested_structure: "Direct",
        improved_answer: "Explain B-tree vs GIN tradeoffs.",
        next_skills: [],
        star_analysis: {
          applicable: false,
          situation_present: false,
          task_present: false,
          action_present: false,
          result_present: false,
          missing_components: [],
          feedback: "",
          improved_star_example: "",
        },
        disclaimer: "Practice assessment only.",
        created_at: new Date().toISOString(),
      },
      {
        id: "e2",
        user_id: "u1",
        session_id: "s1",
        question_id: "q2",
        answer_id: "a2",
        category: "behavioral",
        total_score: 55,
        category_scores: {
          relevance: 12,
          technical_accuracy: 6,
          clarity: 9,
          communication: 10,
          structure: 10,
          practical_examples: 8,
        },
        max_weights: {
          relevance: 20,
          technical_accuracy: 10,
          clarity: 15,
          communication: 15,
          structure: 25,
          practical_examples: 15,
        },
        strengths: ["Stayed calm"],
        missing_points: ["Quantified customer recovery impact"],
        improvements: ["Include concrete result metrics"],
        suggested_structure: "STAR",
        improved_answer: "State downtime reduction metrics cleanly.",
        next_skills: ["Incident Storytelling"],
        star_analysis: {
          applicable: true,
          situation_present: true,
          task_present: true,
          action_present: true,
          result_present: false,
          missing_components: ["Result"],
          feedback: "Add measurable result.",
          improved_star_example: "...",
        },
        disclaimer: "Practice assessment only.",
        created_at: new Date().toISOString(),
      },
    ];

    const populatedReport = await buildComprehensiveLiveReport({
      userId: "u1",
      language: "en",
      jobTitle: "Backend Engineer",
      experienceLevel: "Intermediate",
      questions: qs,
      evaluations: evals,
    });
    expect(populatedReport.overall_score).toBe(70);
    expect(populatedReport.questions_well_answered).toHaveLength(1);
    expect(populatedReport.questions_needing_improvement).toHaveLength(1);
    expect(populatedReport.suggested_better_answers).toHaveLength(2);
    expect(populatedReport.practice_plan.length).toBeGreaterThanOrEqual(1);
  });

  it("5. Generates valid downloadable Interview Report PDF bytes", async () => {
    const sampleSession: InterviewSessionRecord = {
      id: "sess-pdf-1",
      user_id: "u1",
      preparation_id: null,
      job_id: null,
      title: "Backend Engineer — Stripe (Technical)",
      company_name: "Stripe",
      job_title: "Backend Engineer",
      interview_type: "technical",
      difficulty: "Intermediate",
      mode: "voice",
      duration_minutes: 15,
      question_count: 6,
      current_index: 2,
      status: "completed",
      focus_weaknesses: [],
      coach_gender: "female",
      language: "en",
      experience_level: "Intermediate",
      setup_difficulty: "Medium",
      setup_interview_type: "Technical",
      overall_score: 82,
      technical_score: 85,
      communication_score: 80,
      behavioral_score: 79,
      report_summary: {
        confidence_clarity_score: 81,
        relevance_score: 84,
        problem_solving_score: 83,
        overall_summary: "Strong system design fundamentals.",
        strengths: ["Clear API contract reasoning"],
        weaknesses: ["Mention circuit breaker backoff thresholds earlier"],
        practice_plan: ["Practice 1 distributed locking scenario"],
      },
      started_at: new Date().toISOString(),
      paused_at: null,
      completed_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const pdfBuf = await generateInterviewReportPdfBuffer(sampleSession);
    expect(pdfBuf.byteLength).toBeGreaterThan(500);
    expect(pdfBuf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  });

  it("6. Encrypts, loads, and masks Superadmin Voice/TTS/STT/Avatar provider keys without exposing raw secrets", async () => {
    const encTts = encryptSecret("sk-test-eleven-987654321");
    const mockAdmin = {
      from: (table: string) => ({
        select: () => ({
          eq: (_col: string, key: string) => ({
            maybeSingle: async () => {
              if (table === "admin_settings" && key === "interview_voice_secrets") {
                return {
                  data: {
                    setting_value: {
                      tts_api_key: encTts,
                      custom_tts_endpoint: "https://tts.example.com",
                    },
                  },
                };
              }
              if (table === "admin_settings" && key === "interview_coach_config") {
                return {
                  data: {
                    setting_value: {
                      enabled: true,
                      tts_provider: "elevenlabs",
                      stt_provider: "groq_whisper",
                      avatar_provider: "benzwell_live_2d",
                      voice_rate: 1.05,
                    },
                  },
                };
              }
              return { data: null };
            },
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    const cfg = await loadSuperadminInterviewConfig(mockAdmin);
    expect(cfg.tts_provider).toBe("elevenlabs");
    expect(cfg.stt_provider).toBe("groq_whisper");
    expect(cfg.avatar_provider).toBe("benzwell_live_2d");
    expect(cfg.voice_rate).toBe(1.05);

    const secrets = await loadInterviewVoiceSecrets(mockAdmin);
    expect(secrets.tts_api_key).toBe("sk-test-eleven-987654321");

    const masked = maskSecretValue(secrets.tts_api_key);
    expect(masked.configured).toBe(true);
    expect(masked.masked).not.toContain("987654321");
    expect(masked.masked).toContain("••••");
  });

  it("7. Migration 009 safely extends interview_sessions and interview_coach_config", () => {
    const sqlPath = path.join(process.cwd(), "supabase/migrations/009_live_avatar_voice_coach.sql");
    const sql = fs.readFileSync(sqlPath, "utf8");
    for (const col of [
      "coach_gender",
      "language",
      "experience_level",
      "setup_difficulty",
      "setup_interview_type",
      "live_state",
      "conversation_history",
      "config_snapshot",
    ]) {
      expect(sql).toContain(col);
    }
    expect(sql).toContain("tts_provider");
    expect(sql).toContain("stt_provider");
    expect(sql).toContain("avatar_provider");
  });
});
