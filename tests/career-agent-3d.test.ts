import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  loadCareerWorkspaceSnapshot,
  processCareerAssistantQuery,
} from "@/lib/interview/career-assistant";
import { generateNextConversationalTurn } from "@/lib/interview/conversation";
import { computeVisemeFromFrequencyBins } from "@/lib/interview/speech-driver";
import { detectWebGLSupport } from "@/components/3d/career-avatar-stage";
import type { StructuredResume } from "@/types/database";

interface Row extends Record<string, unknown> {
  id?: string;
}

function createAgentMockSupabase(seed?: Partial<Record<string, Row[]>>) {
  const db: Record<string, Row[]> = {
    profiles: seed?.profiles ? [...seed.profiles] : [],
    resumes: seed?.resumes ? [...seed.resumes] : [],
    job_preferences: seed?.job_preferences ? [...seed.job_preferences] : [],
    jobs: seed?.jobs ? [...seed.jobs] : [],
    job_matches: seed?.job_matches ? [...seed.job_matches] : [],
    applications: seed?.applications ? [...seed.applications] : [],
    interview_progress: seed?.interview_progress ? [...seed.interview_progress] : [],
    telegram_connections: seed?.telegram_connections ? [...seed.telegram_connections] : [],
    telegram_reports: seed?.telegram_reports ? [...seed.telegram_reports] : [],
    ai_providers: seed?.ai_providers ? [...seed.ai_providers] : [],
    provider_health: seed?.provider_health ? [...seed.provider_health] : [],
    admin_settings: seed?.admin_settings ? [...seed.admin_settings] : [],
  };

  function queryBuilder(table: string) {
    const filters: Array<(r: Row) => boolean> = [];
    const orders: Array<{ col: string; asc: boolean }> = [];
    let limitCount: number | null = null;

    const run = async () => {
      let rows = (db[table] || []).filter((r) => filters.every((fn) => fn(r))).map((r) => ({ ...r }));
      if (table === "job_matches" || table === "applications") {
        rows = rows.map((r) => ({
          ...r,
          job: db.jobs.find((j) => j.id === r.job_id) || null,
        }));
      }
      if (orders.length > 0) {
        rows.sort((a, b) => {
          for (const o of orders) {
            const av = a[o.col] ?? "";
            const bv = b[o.col] ?? "";
            if (av !== bv) {
              if (typeof av === "number" && typeof bv === "number") {
                return o.asc ? av - bv : bv - av;
              }
              return o.asc ? String(av).localeCompare(String(bv)) : String(bv).localeCompare(String(av));
            }
          }
          return 0;
        });
      }
      if (limitCount !== null) rows = rows.slice(0, limitCount);
      return { data: rows, error: null };
    };

    const builder: Record<string, unknown> = {
      select: () => builder,
      eq: (c: string, v: unknown) => {
        filters.push((r) => r[c] === v);
        return builder;
      },
      gte: (c: string, v: string) => {
        filters.push((r) => String(r[c] || "") >= v);
        return builder;
      },
      in: (c: string, vals: unknown[]) => {
        filters.push((r) => vals.includes(r[c]));
        return builder;
      },
      order: (col: string, opts?: { ascending?: boolean }) => {
        orders.push({ col, asc: opts?.ascending !== false });
        return builder;
      },
      limit: (n: number) => {
        limitCount = n;
        return builder;
      },
      single: async () => {
        const res = await run();
        return { data: res.data[0] ?? null, error: null };
      },
      maybeSingle: async () => {
        const res = await run();
        return { data: res.data[0] ?? null, error: null };
      },
      then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) =>
        run().then(resolve, reject),
    };
    return builder;
  }

  return {
    client: {
      from: (table: string) => queryBuilder(table),
    } as unknown as SupabaseClient,
  };
}

const SAMPLE_RESUME: StructuredResume = {
  full_name: "Ananya Deshpande",
  email: "ananya@example.com",
  phone: "",
  summary: "Platform Engineer specializing in TypeScript, PostgreSQL, and Distributed APIs.",
  skills: ["TypeScript", "Node.js", "PostgreSQL", "Docker"],
  previous_companies: ["CloudMatrix"],
  experience: [
    {
      role: "Backend Engineer",
      company: "CloudMatrix",
      duration: "2023 - Present",
      highlights: ["Designed PostgreSQL event queues processing 100k jobs/day."],
    },
  ],
  education: [{ degree: "B.E. Computer Engineering", institution: "COEP", year: "2023" }],
  projects: [],
  certifications: [],
  achievements: [],
};

describe("3D AI Career Agent & Lip-Sync Architecture", () => {
  it("1. Maps WebAudio FFT speech bins cleanly to lip openness and formant width (0 on silence)", () => {
    const silence = new Uint8Array(64).fill(0);
    expect(computeVisemeFromFrequencyBins(silence)).toEqual({ openness: 0, wide: 0 });

    const vowelPeak = new Uint8Array(64).fill(0);
    for (let i = 1; i < 8; i += 1) vowelPeak[i] = 140;
    for (let i = 8; i < 20; i += 1) vowelPeak[i] = 65;
    const viseme = computeVisemeFromFrequencyBins(vowelPeak);
    expect(viseme.openness).toBeGreaterThan(0.8);
    expect(viseme.wide).toBeCloseTo(0.5, 1);
  });

  it("2. WebGL probe gracefully handles headless Node / unsupported browser environments for 2D fallback", () => {
    expect(typeof detectWebGLSupport()).toBe("boolean");
  });

  it("3. Connects Career Assistant directly to live Supabase records without fabricating jobs or recruiter emails", async () => {
    const mock = createAgentMockSupabase({
      profiles: [{ id: "u1", full_name: "Ananya Deshpande" }],
      resumes: [{ id: "r1", user_id: "u1", file_name: "Ananya_CV.pdf", structured_resume: SAMPLE_RESUME, is_primary: true }],
      job_preferences: [{ user_id: "u1", dream_companies: ["Stripe"], job_categories: ["Backend"] }],
      jobs: [
        {
          id: "j1",
          title: "Senior Backend Engineer",
          company: "Stripe",
          location: "Remote",
          application_url: "https://stripe.com/jobs/1",
          company_website: "https://stripe.com",
          raw_metadata: {},
        },
        {
          id: "j2",
          title: "Platform Engineer",
          company: "Vercel",
          location: "Remote",
          application_url: "https://vercel.com/jobs/2",
          company_website: "https://vercel.com",
          raw_metadata: {},
        },
      ],
      job_matches: [
        {
          user_id: "u1",
          job_id: "j1",
          match_score: 89,
          eligible: true,
          is_dream_company: true,
          matched_skills: ["TypeScript", "PostgreSQL"],
          missing_skills: ["Kubernetes", "Go"],
          match_explanation: "Strong alignment in TypeScript and PostgreSQL systems.",
        },
        {
          user_id: "u1",
          job_id: "j2",
          match_score: 76,
          eligible: true,
          is_dream_company: false,
          matched_skills: ["TypeScript", "Node.js"],
          missing_skills: ["Kubernetes"],
          match_explanation: "Solid TypeScript API skills match role requirements.",
        },
      ],
      applications: [
        { user_id: "u1", job_id: "j1", application_status: "Applied", updated_at: "2026-12-08T08:00:00Z" },
      ],
      interview_progress: [{ user_id: "u1", completed_sessions: 3, average_score: 78, weak_skills: ["System Design"] }],
    });

    const snap = await loadCareerWorkspaceSnapshot({ admin: mock.client, userId: "u1" });
    expect(snap.totalMatchedJobs).toBe(2);
    expect(snap.topMatches[0]?.company).toBe("Stripe");
    expect(snap.missingSkillsSummary[0]?.skill).toBe("Kubernetes");
    expect(snap.applicationStats.applied).toBe(1);

    const strongJobsReply = await processCareerAssistantQuery({
      admin: mock.client,
      userId: "u1",
      message: "What are my strongest matching jobs?",
    });
    expect(strongJobsReply.assistantMessage.text).toContain("Stripe");
    expect(strongJobsReply.assistantMessage.text).toContain("89%");

    const missingSkillsReply = await processCareerAssistantQuery({
      admin: mock.client,
      userId: "u1",
      message: "What skills am I missing?",
    });
    expect(missingSkillsReply.assistantMessage.text).toContain("Kubernetes");

    const appProgressReply = await processCareerAssistantQuery({
      admin: mock.client,
      userId: "u1",
      message: "Show my application progress",
    });
    expect(appProgressReply.assistantMessage.text).toContain("1 Applied");

    // Must NOT fabricate recruiter emails when raw_metadata contains none
    const recruiterReply = await processCareerAssistantQuery({
      admin: mock.client,
      userId: "u1",
      message: "Find recruiters for my target companies",
    });
    expect(recruiterReply.assistantMessage.text).toContain("never fabricate");
    expect(recruiterReply.assistantMessage.text).not.toMatch(/@stripe\.com/);
  });

  it("4. Supports Managerial interview type cleanly inside live conversational interview engine", async () => {
    const turn = await generateNextConversationalTurn({
      userId: "u1",
      coachGender: "male",
      language: "en",
      jobTitle: "Engineering Manager",
      industry: "FinTech",
      setupInterviewType: "Managerial",
      experienceLevel: "Experienced",
      setupDifficulty: "Hard",
      durationMinutes: 15,
      elapsedMinutes: 3,
      currentQuestionNumber: 2,
      maxQuestions: 6,
      interviewStage: "core",
      history: [],
      latestUserAnswer:
        "At CloudMatrix I mentored a squad of five engineers and established weekly architecture RFC reviews that prevented duplicate API schemas.",
      resume: SAMPLE_RESUME,
    } as never);
    expect(turn.questionCategory).toBe("leadership");
  });

  it("5. Migration 010 creates career_agent_conversations RLS and extends Managerial + 3D settings", () => {
    const sqlPath = path.join(process.cwd(), "supabase/migrations/010_career_agent_3d.sql");
    const sql = fs.readFileSync(sqlPath, "utf8");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.career_agent_conversations");
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("Managerial");
    expect(sql).toContain("avatar_quality");
    expect(sql).toContain("avatar_model_url");
    expect(sql).toContain("prefer_2d_fallback");
  });
});
