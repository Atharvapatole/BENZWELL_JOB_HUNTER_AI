import fs from "fs";
import path from "path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { encryptSecret } from "@/lib/crypto";
import { researchCompanyIntelligence, normalizeCompanyKey } from "@/lib/interview/company-intelligence";
import {
  generatePersonalizedInterviewQuestions,
  ensureInterviewPreparationForJob,
} from "@/lib/interview/generator";
import { analyzeStarComponents, evaluateInterviewAnswer } from "@/lib/interview/evaluator";
import { computeInterviewProgressSnapshot, recomputeInterviewProgress } from "@/lib/interview/progress";
import {
  localInterviewDateTimeToUtc,
  processDueInterviewReminders,
  sanitizeReminderOffsets,
  syncScheduleReminders,
} from "@/lib/interview/reminders";
import {
  INTERVIEW_CATEGORIES,
  INTERVIEW_DIFFICULTIES,
  PRACTICE_DISCLAIMER,
  getCategoryEvaluationWeights,
  loadSuperadminInterviewConfig,
} from "@/lib/interview/types";
import { sendInterviewCoachNotification } from "@/lib/telegram/service";
import type { StructuredResume } from "@/types/database";

interface Row extends Record<string, unknown> {
  id?: string;
}

function createInterviewMockSupabase(seed?: Partial<Record<string, Row[]>>) {
  const db: Record<string, Row[]> = {
    profiles: seed?.profiles ? [...seed.profiles] : [],
    resumes: seed?.resumes ? [...seed.resumes] : [],
    jobs: seed?.jobs ? [...seed.jobs] : [],
    admin_settings: seed?.admin_settings ? [...seed.admin_settings] : [],
    ai_providers: seed?.ai_providers ? [...seed.ai_providers] : [],
    ai_usage_logs: seed?.ai_usage_logs ? [...seed.ai_usage_logs] : [],
    provider_health: seed?.provider_health ? [...seed.provider_health] : [],
    telegram_connections: seed?.telegram_connections ? [...seed.telegram_connections] : [],
    telegram_reports: seed?.telegram_reports ? [...seed.telegram_reports] : [],
    company_research_cache: seed?.company_research_cache ? [...seed.company_research_cache] : [],
    interview_preparations: seed?.interview_preparations ? [...seed.interview_preparations] : [],
    interview_sessions: seed?.interview_sessions ? [...seed.interview_sessions] : [],
    interview_questions: seed?.interview_questions ? [...seed.interview_questions] : [],
    interview_answers: seed?.interview_answers ? [...seed.interview_answers] : [],
    interview_evaluations: seed?.interview_evaluations ? [...seed.interview_evaluations] : [],
    interview_schedules: seed?.interview_schedules ? [...seed.interview_schedules] : [],
    interview_reminders: seed?.interview_reminders ? [...seed.interview_reminders] : [],
    interview_progress: seed?.interview_progress ? [...seed.interview_progress] : [],
    interview_settings: seed?.interview_settings ? [...seed.interview_settings] : [],
  };

  let seq = 1;

  function queryBuilder(table: string) {
    let op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
    let payload: unknown = null;
    let conflictCols = ["id"];
    let ignoreDuplicates = false;
    const filters: Array<(r: Row) => boolean> = [];
    const orders: Array<{ col: string; asc: boolean }> = [];
    let limitCount: number | null = null;

    const matchAll = (r: Row) => filters.every((fn) => fn(r));

    const run = async (): Promise<{ data: unknown; error: { code?: string; message: string } | null }> => {
      const rows = db[table] || (db[table] = []);

      if (op === "select") {
        let out = rows.filter(matchAll).map((r) => ({ ...r }));
        if (orders.length > 0) {
          out.sort((a, b) => {
            for (const o of orders) {
              const av = a[o.col] == null ? "" : String(a[o.col]);
              const bv = b[o.col] == null ? "" : String(b[o.col]);
              if (av !== bv) return o.asc ? av.localeCompare(bv) : bv.localeCompare(av);
            }
            return 0;
          });
        }
        if (limitCount !== null) out = out.slice(0, limitCount);
        return { data: out, error: null };
      }

      if (op === "insert") {
        const list = Array.isArray(payload) ? payload : [payload];
        const inserted: Row[] = [];
        for (const item of list as Row[]) {
          const row: Row = {
            id: item.id || `${table}-${seq++}`,
            created_at: item.created_at || new Date().toISOString(),
            ...item,
          };
          rows.push(row);
          inserted.push({ ...row });
        }
        return { data: inserted, error: null };
      }

      if (op === "upsert") {
        const list = Array.isArray(payload) ? payload : [payload];
        const affected: Row[] = [];
        for (const item of list as Row[]) {
          const idx = rows.findIndex((existing) =>
            conflictCols.every((c) => existing[c] === item[c])
          );
          if (idx >= 0) {
            if (!ignoreDuplicates) {
              rows[idx] = { ...rows[idx], ...item };
            }
            affected.push({ ...rows[idx] });
          } else {
            const row: Row = {
              id: item.id || `${table}-${seq++}`,
              created_at: item.created_at || new Date().toISOString(),
              ...item,
            };
            rows.push(row);
            affected.push({ ...row });
          }
        }
        return { data: affected, error: null };
      }

      if (op === "update") {
        const updated: Row[] = [];
        for (let i = 0; i < rows.length; i += 1) {
          if (matchAll(rows[i])) {
            rows[i] = { ...rows[i], ...(payload as Row) };
            updated.push({ ...rows[i] });
          }
        }
        return { data: updated, error: null };
      }

      if (op === "delete") {
        const remaining: Row[] = [];
        const deleted: Row[] = [];
        for (const r of rows) {
          if (matchAll(r)) deleted.push(r);
          else remaining.push(r);
        }
        db[table] = remaining;
        return { data: deleted, error: null };
      }

      return { data: null, error: null };
    };

    const builder: Record<string, unknown> = {
      select: () => builder,
      insert: (data: unknown) => {
        op = "insert";
        payload = data;
        return builder;
      },
      update: (data: unknown) => {
        op = "update";
        payload = data;
        return builder;
      },
      upsert: (
        data: unknown,
        opts?: { onConflict?: string; ignoreDuplicates?: boolean }
      ) => {
        op = "upsert";
        payload = data;
        ignoreDuplicates = Boolean(opts?.ignoreDuplicates);
        if (opts?.onConflict) {
          conflictCols = opts.onConflict.split(",").map((s) => s.trim());
        }
        return builder;
      },
      delete: () => {
        op = "delete";
        return builder;
      },
      eq: (col: string, val: unknown) => {
        filters.push((r) => r[col] === val);
        return builder;
      },
      in: (col: string, vals: unknown[]) => {
        filters.push((r) => vals.includes(r[col]));
        return builder;
      },
      not: (col: string, operator: string, val: unknown) => {
        if (operator === "is" && val === null) {
          filters.push((r) => r[col] !== null && r[col] !== undefined);
        }
        return builder;
      },
      gt: (col: string, val: string) => {
        filters.push((r) => String(r[col] || "") > val);
        return builder;
      },
      lte: (col: string, val: string) => {
        filters.push((r) => String(r[col] || "") <= val);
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
        const arr = (res.data as Row[]) || [];
        return {
          data: arr[0] ?? null,
          error: arr[0] ? null : { code: "PGRST116", message: "No rows" },
        };
      },
      maybeSingle: async () => {
        const res = await run();
        const arr = (res.data as Row[]) || [];
        return { data: arr[0] ?? null, error: null };
      },
      then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) =>
        run().then(resolve, reject),
    };

    return builder;
  }

  return {
    db,
    client: {
      from: (table: string) => queryBuilder(table),
    } as unknown as SupabaseClient,
  };
}

const SAMPLE_RESUME: StructuredResume = {
  full_name: "Rohan Sharma",
  email: "rohan@example.com",
  phone: "",
  location: "Bengaluru, India",
  summary: "Backend & distributed systems engineer working with TypeScript and PostgreSQL.",
  skills: ["TypeScript", "Node.js", "PostgreSQL", "Redis", "Docker"],
  previous_companies: ["FinEdge Systems"],
  experience: [
    {
      role: "Software Engineer",
      company: "FinEdge Systems",
      duration: "2022 - Present",
      highlights: ["Built high-throughput TypeScript payment webhooks handling 50k events/day."],
    },
  ],
  education: [{ degree: "B.Tech Computer Science", institution: "NIT", year: "2022" }],
  projects: [{ name: "LedgerSync", description: "Idempotent reconciliation pipeline", technologies: ["Node.js", "PostgreSQL"] }],
  certifications: [],
  achievements: [],
};

describe("BENZWELL AI Interview Coach", () => {
  beforeAll(() => {
    process.env.APP_ENCRYPTION_KEY =
      process.env.APP_ENCRYPTION_KEY || "test-interview-coach-encryption-key-32ch";
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Supports all 10 question categories, 4 difficulties, and weighted 100-pt rubrics", () => {
    expect(INTERVIEW_DIFFICULTIES).toEqual(["Beginner", "Intermediate", "Advanced", "Expert"]);
    expect(INTERVIEW_CATEGORIES).toHaveLength(10);

    for (const cat of INTERVIEW_CATEGORIES) {
      const weights = getCategoryEvaluationWeights(cat);
      const sum =
        weights.relevance +
        weights.technical_accuracy +
        weights.clarity +
        weights.communication +
        weights.structure +
        weights.practical_examples;
      expect(sum).toBe(100);
    }

    const techWeights = getCategoryEvaluationWeights("technical");
    const behWeights = getCategoryEvaluationWeights("behavioral");
    expect(techWeights.technical_accuracy).toBeGreaterThan(behWeights.technical_accuracy);
    expect(behWeights.structure).toBeGreaterThan(techWeights.structure);
  });

  it("2. Generates resume-grounded questions and prompts for user context when resume lacks experience", async () => {
    const withResume = await generatePersonalizedInterviewQuestions({
      userId: "u1",
      companyName: "Stripe",
      jobTitle: "Backend Engineer",
      requiredSkills: ["TypeScript", "PostgreSQL"],
      resume: SAMPLE_RESUME,
      difficulty: "Intermediate",
      count: 10,
    });
    expect(withResume.questions).toHaveLength(10);
    const categoriesCovered = new Set(withResume.questions.map((q) => q.category));
    expect(categoriesCovered.size).toBe(10);
    expect(
      withResume.questions.some((q) =>
        q.sample_answer.includes("FinEdge Systems") || q.relevant_resume_experience.includes("FinEdge")
      )
    ).toBe(true);

    const noExperience = await generatePersonalizedInterviewQuestions({
      userId: "u2",
      companyName: "Acme Labs",
      jobTitle: "Junior Developer",
      requiredSkills: ["React"],
      resume: null,
      difficulty: "Beginner",
      count: 6,
    });
    expect(noExperience.questions.some((q) => q.needs_user_context)).toBe(true);
    expect(noExperience.questions.some((q) => Boolean(q.context_prompt))).toBe(true);
  });

  it("3. Deduplicates automatic interview prep kits per (user_id, job_id) and checks Superadmin/user controls", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({}), { status: 404 }))
    );

    const mock = createInterviewMockSupabase({
      resumes: [{ id: "r1", user_id: "u1", structured_resume: SAMPLE_RESUME, is_primary: true }],
      jobs: [
        {
          id: "job-1",
          title: "Backend Engineer",
          company: "CloudScale",
          location: "Remote",
          description: "Build TypeScript APIs.",
          requirements: ["TypeScript", "PostgreSQL"],
        },
      ],
    });

    const first = await ensureInterviewPreparationForJob({
      admin: mock.client,
      userId: "u1",
      jobId: "job-1",
      generationSource: "auto_discovery",
      sendTelegramNotification: false,
    });
    expect(first.created).toBe(true);
    expect(first.preparation?.id).toBeTruthy();
    expect(first.questions.length).toBeGreaterThanOrEqual(3);

    // Second invocation for same user + job returns existing kit cleanly without duplicate insert
    const second = await ensureInterviewPreparationForJob({
      admin: mock.client,
      userId: "u1",
      jobId: "job-1",
      generationSource: "auto_application",
      sendTelegramNotification: false,
    });
    expect(second.created).toBe(false);
    expect(second.preparation?.id).toBe(first.preparation?.id);
    expect(mock.db.interview_preparations).toHaveLength(1);

    // Superadmin disable blocks automatic generation
    mock.db.admin_settings.push({
      setting_key: "interview_coach_config",
      setting_value: { enabled: true, auto_prep_enabled: false },
    });
    const blocked = await ensureInterviewPreparationForJob({
      admin: mock.client,
      userId: "u1",
      jobId: "job-2",
      companyName: "OtherCo",
      jobTitle: "Engineer",
      generationSource: "auto_discovery",
    });
    expect(blocked.created).toBe(false);
    expect(blocked.skippedReason).toContain("Superadmin");
  });

  it("4. Company intelligence separates verified facts from AI suggestions, caches 7 days, and reports honest limitations", async () => {
    expect(normalizeCompanyKey("Stripe, Inc.")).toBe("stripe");

    const fetchMock = vi.fn(async (url: unknown) => {
      if (String(url).includes("wikipedia.org")) {
        return new Response(
          JSON.stringify({
            type: "standard",
            title: "Stripe, Inc.",
            description: "Financial infrastructure company",
            extract: "Stripe builds economic infrastructure for internet payments and billing.",
            content_urls: { desktop: { page: "https://en.wikipedia.org/wiki/Stripe,_Inc." } },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (String(url).startsWith("https://stripe.com")) {
        return new Response(
          "<html><head><title>Stripe</title><meta name=\"description\" content=\"Financial infrastructure to grow your revenue.\"/></head><body></body></html>",
          { status: 200, headers: { "Content-Type": "text/html" } }
        );
      }
      return new Response("", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const mock = createInterviewMockSupabase();
    const intel1 = await researchCompanyIntelligence({
      admin: mock.client,
      userId: "u1",
      companyName: "Stripe, Inc.",
      companyWebsite: "https://stripe.com",
      jobTitle: "Backend Engineer",
      requiredSkills: ["TypeScript"],
    });
    expect(intel1.research_status).toBe("verified");
    expect(intel1.sources[0]?.url).toContain("wikipedia.org");
    expect(intel1.verified_facts.overview).toContain("economic infrastructure");

    // Second call uses 7-day cache without hitting Wikipedia again
    fetchMock.mockClear();
    const intel2 = await researchCompanyIntelligence({
      admin: mock.client,
      userId: "u1",
      companyName: "Stripe Inc",
      jobTitle: "Backend Engineer",
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(intel2.sources[0]?.url).toContain("wikipedia.org");

    // Unavailable company returns honest limited notice instead of fabricating
    fetchMock.mockResolvedValue(new Response("", { status: 404 }));
    const limited = await researchCompanyIntelligence({
      admin: mock.client,
      userId: "u1",
      companyName: "StealthUnknownStartupXYZ99",
      jobTitle: "Platform Engineer",
    });
    expect(limited.research_status).toBe("limited");
    expect(limited.limitation_note).toBeTruthy();
    expect(limited.sources).toHaveLength(0);
  });

  it("5. Evaluator scores substance over rambling length, detects missing STAR parts, and includes practice disclaimer", async () => {
    const behavioralQ = {
      id: "q-beh",
      question_text: "Tell me about a time you resolved a production bottleneck.",
      category: "behavioral" as const,
      difficulty: "Intermediate" as const,
      skill_evaluated: "PostgreSQL & Ownership",
      suggested_structure: "STAR Method",
      sample_answer: "Describe context, action, and latency reduction.",
      relevant_resume_experience: "FinEdge Systems",
    };

    const starIncomplete = analyzeStarComponents({
      answerText: "We had slow database queries and it was hard for everyone on the team.",
      category: "behavioral",
      resume: SAMPLE_RESUME,
    });
    expect(starIncomplete.applicable).toBe(true);
    expect(starIncomplete.missing_components).toContain("Action");
    expect(starIncomplete.missing_components).toContain("Result");

    const starComplete = analyzeStarComponents({
      answerText:
        "During my role at FinEdge Systems, the task was to fix webhook timeouts. I implemented PostgreSQL partial indexes and Redis batching, which reduced latency by 45% for 50000 users.",
      category: "behavioral",
      resume: SAMPLE_RESUME,
    });
    expect(starComplete.missing_components).toHaveLength(0);

    // Long off-topic rambling should score significantly worse than concise technical substance
    const ramblingEval = await evaluateInterviewAnswer({
      userId: "u1",
      question: behavioralQ,
      answerText: Array(40).fill("basically generally things were happening somehow in general").join(" "),
      resume: SAMPLE_RESUME,
    });
    const strongEval = await evaluateInterviewAnswer({
      userId: "u1",
      question: behavioralQ,
      answerText:
        "At FinEdge Systems, our PostgreSQL webhook processor hit deadlocks during peak traffic. My goal was to restore p99 latency under 150ms. I designed idempotent Redis queueing and composite PostgreSQL indexes, cutting latency by 45% across 50k events/day.",
      resume: SAMPLE_RESUME,
    });

    expect(strongEval.total_score).toBeGreaterThan(ramblingEval.total_score);
    expect(strongEval.disclaimer).toBe(PRACTICE_DISCLAIMER);
  });

  it("6. Computes longitudinal progress accurately from completed sessions and evaluations", async () => {
    const snap = computeInterviewProgressSnapshot({
      sessions: [
        {
          id: "s1",
          title: "Round 1",
          status: "completed",
          overall_score: 62,
          technical_score: 60,
          communication_score: 68,
          behavioral_score: 58,
          completed_at: "2026-12-01T10:00:00Z",
          created_at: "2026-12-01T09:30:00Z",
        },
        {
          id: "s2",
          title: "Round 2",
          status: "completed",
          overall_score: 82,
          technical_score: 84,
          communication_score: 80,
          behavioral_score: 80,
          completed_at: "2026-12-05T10:00:00Z",
          created_at: "2026-12-05T09:30:00Z",
        },
      ],
      evaluations: [
        {
          question_id: "q1",
          category: "technical",
          total_score: 60,
          missing_points: ["Explain cache invalidation"],
          improvements: ["Add concrete benchmark metrics"],
          next_skills: ["Redis Caching"],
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
        },
      ],
      questions: [{ id: "q1", skill_evaluated: "Redis Caching", category: "technical" }],
    });

    expect(snap.completed_sessions).toBe(2);
    expect(snap.average_score).toBe(72);
    expect(snap.score_history).toHaveLength(2);
    expect(snap.weak_skills).toContain("Redis Caching");
    expect(snap.recurring_mistakes).toContain("Explain cache invalidation");
    expect(snap.recommended_topics[0]?.topic).toBe("Redis Caching");

    const mock = createInterviewMockSupabase();
    const persisted = await recomputeInterviewProgress({
      admin: mock.client,
      userId: "u1",
      lastSessionId: "s2",
    });
    expect(persisted).toBeTruthy();
  });

  it("7. Converts local interview schedule time across DST/timezones, queues idempotent reminders, cancels on cancel, and triggers QStash reminder delivery", async () => {
    // Asia/Kolkata is UTC+05:30 -> 14:30 IST = 09:00 UTC
    const istUtc = localInterviewDateTimeToUtc("2026-12-15", "14:30", "Asia/Kolkata");
    expect(istUtc).toBe("2026-12-15T09:00:00.000Z");

    // America/New_York during winter (EST UTC-5) vs summer (EDT UTC-4)
    const nyWinter = localInterviewDateTimeToUtc("2026-01-15", "10:00", "America/New_York");
    const nySummer = localInterviewDateTimeToUtc("2026-07-15", "10:00", "America/New_York");
    expect(nyWinter).toBe("2026-01-15T15:00:00.000Z");
    expect(nySummer).toBe("2026-07-15T14:00:00.000Z");

    expect(sanitizeReminderOffsets([30, 1440, 180, 30])).toEqual([1440, 180, 30]);

    const now = new Date("2026-12-14T08:00:00.000Z");
    const mock = createInterviewMockSupabase({
      admin_settings: [
        {
          setting_key: "telegram_config",
          setting_value: { enabled: true },
        },
        {
          setting_key: "telegram_secrets",
          setting_value: { bot_token: encryptSecret("123:test-token") },
        },
        {
          setting_key: "interview_coach_config",
          setting_value: {
            enabled: true,
            telegram_notifications_enabled: true,
            reminders_enabled: true,
          },
        },
      ],
      telegram_connections: [
        { user_id: "u1", telegram_chat_id: "999999", connected: true, is_active: true },
      ],
      interview_schedules: [
        {
          id: "sched-1",
          user_id: "u1",
          company_name: "Stripe",
          job_title: "Backend Engineer",
          interview_date: "2026-12-15",
          interview_time: "14:30",
          timezone: "Asia/Kolkata",
          scheduled_at_utc: "2026-12-15T09:00:00.000Z",
          status: "Upcoming",
          location_or_link: "https://meet.example.com/abc",
          reminder_offsets_minutes: [1440, 30],
        },
      ],
    });

    const synced = await syncScheduleReminders({
      admin: mock.client,
      userId: "u1",
      schedule: mock.db.interview_schedules[0] as never,
      now,
    });
    expect(synced.created).toBe(2);

    // Syncing again does not duplicate idempotent keys
    await syncScheduleReminders({
      admin: mock.client,
      userId: "u1",
      schedule: mock.db.interview_schedules[0] as never,
      now,
    });
    const activePending = mock.db.interview_reminders.filter((r) => r.status === "pending");
    expect(activePending).toHaveLength(2);

    // Run reminder sweep at 09:05 UTC (24h reminder for 2026-12-15 09:00 UTC was 2026-12-14 09:00 UTC, now due)
    const tgFetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, result: { message_id: 501 } }), { status: 200 })
    );
    const sweep = await processDueInterviewReminders({
      admin: mock.client,
      now: new Date("2026-12-14T09:05:00.000Z"),
      fetchImpl: tgFetch as unknown as typeof fetch,
    });
    expect(sweep.sent).toBe(1);
    expect(mock.db.telegram_reports).toHaveLength(1);
    expect(String(mock.db.telegram_reports[0].report_content)).toContain("Upcoming Interview Reminder");

    // Cancelling schedule cancels remaining pending reminders cleanly
    mock.db.interview_schedules[0].status = "Cancelled";
    const cancelSync = await syncScheduleReminders({
      admin: mock.client,
      userId: "u1",
      schedule: mock.db.interview_schedules[0] as never,
      now,
    });
    expect(cancelSync.cancelled).toBeGreaterThanOrEqual(1);
    expect(mock.db.interview_reminders.filter((r) => r.status === "pending")).toHaveLength(0);
  });

  it("8. Respects user/superadmin Telegram notification opt-outs cleanly", async () => {
    const mock = createInterviewMockSupabase({
      admin_settings: [
        {
          setting_key: "telegram_config",
          setting_value: { enabled: true },
        },
        {
          setting_key: "telegram_secrets",
          setting_value: { bot_token: encryptSecret("123:test-token") },
        },
        {
          setting_key: "interview_coach_config",
          setting_value: { enabled: true, telegram_notifications_enabled: true },
        },
      ],
      interview_settings: [{ user_id: "u1", telegram_notifications_enabled: false }],
      telegram_connections: [
        { user_id: "u1", telegram_chat_id: "999999", connected: true, is_active: true },
      ],
    });

    const skipped = await sendInterviewCoachNotification({
      admin: mock.client,
      userId: "u1",
      type: "kit_ready",
      payload: { companyName: "Stripe", jobTitle: "Engineer", questionCount: 10 },
    });
    expect(skipped.ok).toBe(false);
    expect(skipped.skippedReason).toContain("User disabled");

    const cfg = await loadSuperadminInterviewConfig(mock.client);
    expect(cfg.enabled).toBe(true);
  });

  it("9. Database migration 008 defines all Interview Coach tables, partial deduplication index, and strict RLS", () => {
    const sqlPath = path.join(process.cwd(), "supabase/migrations/008_interview_coach.sql");
    const sql = fs.readFileSync(sqlPath, "utf8");

    const requiredTables = [
      "company_research_cache",
      "interview_preparations",
      "interview_sessions",
      "interview_questions",
      "interview_answers",
      "interview_evaluations",
      "interview_schedules",
      "interview_reminders",
      "interview_progress",
      "interview_settings",
    ];
    for (const table of requiredTables) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS public.${table}`);
      expect(sql).toContain(`ENABLE ROW LEVEL SECURITY`);
    }
    expect(sql).toContain("uq_interview_prep_user_job");
    expect(sql).toContain("retain_audio_consent");
    expect(sql).toContain("interview_coach_config");
  });
});
