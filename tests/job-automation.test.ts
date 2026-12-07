import fs from "fs";
import path from "path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isAuthorizedCronRequest } from "@/lib/cron/auth";
import { arbeitnowAdapter } from "@/lib/jobs/adapters/arbeitnow";
import { greenhouseAdapter } from "@/lib/jobs/adapters/greenhouse";
import { leverAdapter } from "@/lib/jobs/adapters/lever";
import { theMuseAdapter } from "@/lib/jobs/adapters/themuse";
import type { JobSourceAdapter } from "@/lib/jobs/adapters/types";
import { runJobDiscoveryForUser, validateUserReadinessForDiscovery } from "@/lib/jobs/discovery";
import { computeJobFingerprint, extractJobSignals } from "@/lib/jobs/extractor";
import { scoreJobMatch } from "@/lib/jobs/matcher";
import {
  checkAndRunMissedDailyCatchup,
  claimNextDiscoveryTask,
  enqueueDailyDiscoveryTasks,
  getNextScheduledExecution,
  getZonedDateKey,
  processQueuedDiscoveryTasks,
} from "@/lib/jobs/scheduler";
import { encryptSecret } from "@/lib/crypto";
import { buildDailyReportForUser, sendDailyReportToUser } from "@/lib/telegram/service";

interface Row extends Record<string, unknown> {
  id?: string;
}

function createMockSupabase(seed?: Partial<Record<string, Row[]>>) {
  const db: Record<string, Row[]> = {
    profiles: seed?.profiles ? [...seed.profiles] : [],
    resumes: seed?.resumes ? [...seed.resumes] : [],
    job_preferences: seed?.job_preferences ? [...seed.job_preferences] : [],
    jobs: seed?.jobs ? [...seed.jobs] : [],
    job_matches: seed?.job_matches ? [...seed.job_matches] : [],
    applications: seed?.applications ? [...seed.applications] : [],
    telegram_connections: seed?.telegram_connections ? [...seed.telegram_connections] : [],
    telegram_reports: seed?.telegram_reports ? [...seed.telegram_reports] : [],
    notification_preferences: seed?.notification_preferences ? [...seed.notification_preferences] : [],
    job_source_configs: seed?.job_source_configs ? [...seed.job_source_configs] : [],
    scheduler_runs: seed?.scheduler_runs ? [...seed.scheduler_runs] : [],
    job_discovery_tasks: seed?.job_discovery_tasks ? [...seed.job_discovery_tasks] : [],
    ai_tasks: seed?.ai_tasks ? [...seed.ai_tasks] : [],
    admin_settings: seed?.admin_settings ? [...seed.admin_settings] : [],
  };

  let seq = 1;

  function queryBuilder(table: string) {
    let op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
    let payload: unknown = null;
    let conflictCols = ["id"];
    const filters: Array<(r: Row) => boolean> = [];
    const orders: Array<{ col: string; asc: boolean }> = [];
    let limitCount: number | null = null;

    const matchAll = (r: Row) => filters.every((fn) => fn(r));

    const run = async (): Promise<{ data: unknown; error: { code?: string; message: string } | null }> => {
      const rows = db[table] || [];

      if (op === "select") {
        let out = rows.filter(matchAll).map((r) => ({ ...r }));
        if (table === "job_matches") {
          out = out.map((m) => ({ ...m, job: db.jobs.find((j) => j.id === m.job_id) || null }));
        }
        if (table === "applications") {
          out = out.map((a) => ({ ...a, job: db.jobs.find((j) => j.id === a.job_id) || null }));
        }
        if (orders.length > 0) {
          out.sort((a, b) => {
            for (const o of orders) {
              const av = a[o.col] as string | number | boolean;
              const bv = b[o.col] as string | number | boolean;
              if (av === bv) continue;
              return o.asc ? (av > bv ? 1 : -1) : av < bv ? 1 : -1;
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
        for (const item of list) {
          const rec = { ...(item as Row) };
          if (table === "job_discovery_tasks" || table === "scheduler_runs") {
            const uniqueField = table === "job_discovery_tasks" ? "idempotency_key" : "run_key";
            if (rec[uniqueField] && rows.some((r) => r[uniqueField] === rec[uniqueField])) {
              return { data: null, error: { code: "23505", message: `duplicate key ${uniqueField}` } };
            }
          }
          if (!rec.id) rec.id = `${table}-${seq++}`;
          if (!rec.created_at) rec.created_at = new Date().toISOString();
          if (table === "job_discovery_tasks") {
            rec.retry_count ??= 0;
            rec.max_retries ??= 3;
          }
          rows.push(rec);
          inserted.push({ ...rec });
        }
        return { data: inserted, error: null };
      }

      if (op === "update") {
        const updated: Row[] = [];
        for (const r of rows) {
          if (matchAll(r)) {
            Object.assign(r, payload as Record<string, unknown>);
            updated.push({ ...r });
          }
        }
        return { data: updated, error: null };
      }

      if (op === "upsert") {
        const items = Array.isArray(payload) ? payload : [payload];
        const saved: Row[] = [];
        for (const item of items) {
          const rec = { ...(item as Row) };
          const idx = rows.findIndex((r) => conflictCols.every((c) => r[c] === rec[c]));
          if (idx >= 0) {
            rows[idx] = { ...rows[idx], ...rec };
            saved.push({ ...rows[idx] });
          } else {
            if (!rec.id) rec.id = `${table}-${seq++}`;
            if (!rec.created_at) rec.created_at = new Date().toISOString();
            rows.push(rec);
            saved.push({ ...rec });
          }
        }
        return { data: saved, error: null };
      }

      if (op === "delete") {
        db[table] = rows.filter((r) => !matchAll(r));
        return { data: [], error: null };
      }

      return { data: null, error: null };
    };

    const builder = {
      select() {
        return builder;
      },
      insert(d: unknown) {
        op = "insert";
        payload = d;
        return builder;
      },
      update(d: unknown) {
        op = "update";
        payload = d;
        return builder;
      },
      upsert(d: unknown, opts?: { onConflict?: string }) {
        op = "upsert";
        payload = d;
        conflictCols = (opts?.onConflict || "id").split(",").map((s) => s.trim());
        return builder;
      },
      delete() {
        op = "delete";
        return builder;
      },
      eq(col: string, val: unknown) {
        filters.push((r) => r[col] === val);
        return builder;
      },
      neq(col: string, val: unknown) {
        filters.push((r) => r[col] !== val);
        return builder;
      },
      in(col: string, vals: unknown[]) {
        filters.push((r) => vals.includes(r[col]));
        return builder;
      },
      is(col: string, val: null) {
        filters.push((r) => (val === null ? r[col] === null || r[col] === undefined : r[col] === val));
        return builder;
      },
      gte(col: string, val: string) {
        filters.push((r) => String(r[col] || "") >= val);
        return builder;
      },
      gt(col: string, val: string) {
        filters.push((r) => String(r[col] || "") > val);
        return builder;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        orders.push({ col, asc: opts?.ascending !== false });
        return builder;
      },
      limit(n: number) {
        limitCount = n;
        return builder;
      },
      async maybeSingle() {
        const res = await run();
        const arr = Array.isArray(res.data) ? res.data : [];
        return { data: arr[0] || null, error: res.error };
      },
      async single() {
        const res = await run();
        const arr = Array.isArray(res.data) ? res.data : [];
        return { data: arr[0] || null, error: arr[0] ? res.error : res.error || { message: "Not found" } };
      },
      then<T1 = unknown, T2 = never>(
        ok?: ((v: { data: unknown; error: { code?: string; message: string } | null }) => T1 | PromiseLike<T1>) | null,
        err?: ((r: unknown) => T2 | PromiseLike<T2>) | null
      ) {
        return run().then(ok ?? undefined, err ?? undefined);
      },
    };
    return builder;
  }

  return {
    db,
    from(t: string) {
      return queryBuilder(t);
    },
    async rpc() {
      return { data: null, error: { code: "PGRST202", message: "Could not find the function claim_next_discovery_task" } };
    },
  } as unknown as SupabaseClient & { db: typeof db };
}

beforeAll(() => {
  process.env.APP_ENCRYPTION_KEY = "benzwell-test-encryption-key-32-chars!";
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Test A — Personalized Job Discovery, Eligibility Filtering & Unfiltered-Dump Prevention", () => {
  it("blocks discovery when resume is missing or unparsed instead of running with dummy keywords", async () => {
    const supabase = createMockSupabase({
      profiles: [{ id: "u-no-resume", full_name: "New User", account_status: "active", onboarding_completed: false }],
      job_preferences: [{ user_id: "u-no-resume", job_titles: [], skills: [] }],
      resumes: [],
    });

    const readiness = await validateUserReadinessForDiscovery(supabase, "u-no-resume");
    expect(readiness.ready).toBe(false);
    expect(readiness.code).toBe("RESUME_MISSING");

    await expect(runJobDiscoveryForUser("u-no-resume", { admin: supabase })).rejects.toThrow(/upload and parse/i);
  });

  it("discovers, deduplicates, filters irrelevant roles, highlights Dream Companies without restricting other employers, and explains matches", async () => {
    const supabase = createMockSupabase({
      profiles: [{ id: "u-dev", full_name: "Atharva", account_status: "active", onboarding_completed: true }],
      resumes: [
        {
          id: "res-1",
          user_id: "u-dev",
          is_primary: true,
          structured_resume: {
            full_name: "Atharva",
            email: "a@example.com",
            phone: "9999999999",
            summary: "Junior Python & FastAPI Developer building backend APIs and PostgreSQL microservices.",
            skills: ["Python", "FastAPI", "PostgreSQL", "Docker", "SQL"],
            experience: [{ company: "StartupX", role: "Python Developer Intern", duration: "6 months", highlights: ["Built FastAPI REST services with PostgreSQL"] }],
            previous_companies: ["StartupX"],
            education: [{ institution: "Pune Univ", degree: "B.Tech Computer Science" }],
            certifications: [],
            projects: [{ name: "API Engine", description: "FastAPI + PostgreSQL backend", technologies: ["Python", "FastAPI", "Docker"] }],
            achievements: [],
            years_of_experience: 1,
          },
        },
      ],
      job_preferences: [
        {
          user_id: "u-dev",
          job_titles: ["Junior Python Developer", "Backend Developer"],
          job_categories: ["Software Engineering", "Backend"],
          skills: ["Python", "FastAPI", "PostgreSQL"],
          dream_companies: ["Stripe"],
          priority_companies: ["Stripe"],
          excluded_companies: ["SpamAgency"],
          preferred_locations: [{ country: "India", city: "Bengaluru" }],
          remote_preference: "remote",
          experience_level: "Junior",
          agent_active: true,
          auto_search_enabled: true,
        },
      ],
    });

    const mockAdapter: JobSourceAdapter = {
      sourceKey: "mock_feed",
      displayName: "Mock Test Feed",
      async search() {
        return {
          source: "mock_feed",
          jobs: [
            {
              source: "mock_feed",
              source_job_id: "j-dream",
              title: "Junior Python Developer",
              company: "Stripe",
              description: "Build reliable backend APIs with Python, FastAPI, Django, and PostgreSQL.",
              requirements: ["Python", "FastAPI", "Django", "PostgreSQL"],
              location: "Remote",
              is_remote: true,
              job_type: "Full-time",
              experience: "Junior",
              application_url: "https://stripe.com/jobs/101?utm_source=test",
              application_method: "external_redirect",
              posted_at: new Date().toISOString(),
            },
            {
              source: "mock_feed",
              source_job_id: "j-other-good",
              title: "Backend Developer (Python)",
              company: "Shopify",
              description: "Remote backend engineering with Python, PostgreSQL, and Docker.",
              requirements: ["Python", "PostgreSQL", "Docker"],
              location: "Remote",
              is_remote: true,
              job_type: "Full-time",
              experience: "Junior",
              application_url: "https://shopify.com/careers/202",
              application_method: "external_redirect",
              posted_at: new Date().toISOString(),
            },
            // Cross-source duplicate of Shopify job (different URL) -> fingerprint deduplicates!
            {
              source: "mock_feed",
              source_job_id: "j-other-dup",
              title: "Backend Developer (Python)",
              company: "Shopify Inc.",
              description: "Remote backend engineering with Python, PostgreSQL, and Docker.",
              location: "Remote",
              is_remote: true,
              job_type: "Full-time",
              application_url: "https://boards.example.com/shopify/202",
              application_method: "external_redirect",
            },
            // Completely unrelated job (Registered Nurse) -> must be filtered ineligible
            {
              source: "mock_feed",
              source_job_id: "j-nurse",
              title: "Registered ICU Nurse",
              company: "City Hospital",
              description: "Provide bedside clinical ICU care and patient triage.",
              requirements: ["Clinical Nursing", "BLS", "ACLS"],
              location: "Remote",
              is_remote: true,
              job_type: "Full-time",
              application_url: "https://hospital.example.com/nurse/1",
              application_method: "external_redirect",
            },
            // Senior Principal over-leveled role -> must be filtered ineligible for Junior
            {
              source: "mock_feed",
              source_job_id: "j-principal",
              title: "Principal Staff Architect",
              company: "MegaCorp",
              description: "10+ years of distributed architecture experience with Python and Go.",
              requirements: ["Python", "Go"],
              location: "Remote",
              is_remote: true,
              job_type: "Full-time",
              application_url: "https://megacorp.example.com/principal",
              application_method: "external_redirect",
            },
            // Excluded company -> filtered & score <= 15
            {
              source: "mock_feed",
              source_job_id: "j-excluded",
              title: "Junior Python Developer",
              company: "SpamAgency",
              description: "Python FastAPI backend role.",
              requirements: ["Python", "FastAPI"],
              location: "Remote",
              is_remote: true,
              job_type: "Full-time",
              application_url: "https://spamagency.example.com/job/1",
              application_method: "external_redirect",
            },
            // Expired listing -> skipped prior to save
            {
              source: "mock_feed",
              source_job_id: "j-expired",
              title: "Junior Python Developer [Closed]",
              company: "OldCorp",
              description: "This position has been filled and is no longer accepting applications.",
              location: "Remote",
              is_remote: true,
              job_type: "Full-time",
              application_url: "https://oldcorp.example.com/closed",
              application_method: "external_redirect",
            },
          ],
        };
      },
    };

    const summary = await runJobDiscoveryForUser("u-dev", {
      admin: supabase,
      adaptersOverride: [mockAdapter],
    });

    // Expired excluded, duplicate Shopify dropped -> 5 unique active saved jobs
    expect(summary.discoveredCount).toBe(5);
    // Stripe & Shopify qualify; Nurse, Principal, SpamAgency filtered out!
    expect(summary.relevantCount).toBe(2);
    expect(summary.filteredOutCount).toBe(3);
    expect(summary.dreamMatchesCount).toBe(1);

    const savedMatches = supabase.db.job_matches;
    const stripeMatch = savedMatches.find((m) =>
      String((supabase.db.jobs.find((j) => j.id === m.job_id) || {}).company) === "Stripe"
    );
    const shopifyMatch = savedMatches.find((m) =>
      String((supabase.db.jobs.find((j) => j.id === m.job_id) || {}).company) === "Shopify"
    );
    const nurseMatch = savedMatches.find((m) =>
      String((supabase.db.jobs.find((j) => j.id === m.job_id) || {}).company) === "City Hospital"
    );

    expect(stripeMatch?.eligible).toBe(true);
    expect(stripeMatch?.is_dream_company).toBe(true);
    expect(Number(stripeMatch?.match_score)).toBeGreaterThanOrEqual(80);
    expect(stripeMatch?.missing_skills).toContain("Django");

    // Non-dream company Shopify still surfaced cleanly!
    expect(shopifyMatch?.eligible).toBe(true);
    expect(shopifyMatch?.is_dream_company).toBe(false);
    expect(Number(shopifyMatch?.match_score)).toBeGreaterThanOrEqual(65);

    // Nurse strictly marked ineligible and excluded from main feed (< 50)
    expect(nurseMatch?.eligible).toBe(false);
    expect(nurseMatch?.match_tier).toBe("ineligible");
    expect(Number(nurseMatch?.match_score)).toBeLessThan(50);
  });

  it("ensures adapters NEVER dump unfiltered jobs when zero listings match user keywords", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const u = String(url);
        if (u.includes("arbeitnow")) {
          return new Response(
            JSON.stringify({
              data: [{ slug: "a1", company_name: "Klinik", title: "Krankenpfleger", description: "Pflege", remote: false, url: "https://a.de/1" }],
            }),
            { status: 200 }
          );
        }
        if (u.includes("themuse")) {
          return new Response(
            JSON.stringify({
              results: [{ id: 1, name: "Corporate Tax Counsel", company: { name: "LawFirm" }, refs: { landing_page: "https://muse.com/1" } }],
            }),
            { status: 200 }
          );
        }
        if (u.includes("greenhouse")) {
          return new Response(
            JSON.stringify({
              jobs: [{ id: 1, title: "Workplace Facilities Manager", absolute_url: "https://gh.io/1", location: { name: "NY" }, content: "Office maintenance" }],
            }),
            { status: 200 }
          );
        }
        if (u.includes("lever")) {
          return new Response(
            JSON.stringify([{ id: "l1", text: "Executive Chef", hostedUrl: "https://lever.co/1", descriptionPlain: "Culinary kitchen management" }]),
            { status: 200 }
          );
        }
        return new Response("{}", { status: 404 });
      })
    );

    const query = { keywords: ["Rust", "Kubernetes"], dreamCompanies: [], locations: [], limit: 10 };
    const [arb, muse, gh, lev] = await Promise.all([
      arbeitnowAdapter.search(query),
      theMuseAdapter.search(query),
      greenhouseAdapter.search(query),
      leverAdapter.search(query),
    ]);

    expect(arb.jobs).toHaveLength(0);
    expect(muse.jobs).toHaveLength(0);
    expect(gh.jobs).toHaveLength(0);
    expect(lev.jobs).toHaveLength(0);

    // Also verify word-boundary skill checks avoid false positives ("Go" inside "good")
    const falsePositiveCheck = scoreJobMatch({
      job: {
        title: "Store Cashier",
        company: "Retail Mart",
        description: "Provide good customer service and assist waiting shoppers with checkout.",
        requirements: [],
        location: "Remote",
        is_remote: true,
        salary_min: null,
        salary_max: null,
        job_type: "Full-time",
        experience: null,
      },
      resume: {
        full_name: "Dev",
        email: "d@x.com",
        phone: "1",
        summary: "Backend Go & AI Developer",
        skills: ["Go", "AI", "UI", "IT"],
        experience: [],
        previous_companies: [],
        education: [],
        certifications: [],
        projects: [],
        achievements: [],
      },
      preferences: { job_titles: ["Backend Developer"], skills: ["Go", "AI"] },
    });
    expect(falsePositiveCheck.matched_skills).toHaveLength(0);
    expect(falsePositiveCheck.eligible).toBe(false);
    expect(computeJobFingerprint("Dev", "Stripe Inc.", "Remote")).toBe(
      computeJobFingerprint("Dev", "Stripe", "Remote, US")
    );
    expect(extractJobSignals({ title: "Python Dev", description: "Requires 3+ years experience with Python" }).minYearsRequired).toBe(3);
  });
});

describe("Test B, C, D & E — Daily Scheduling, Queue Retries, User Isolation, Telegram & Security", () => {
  it("Test B1: verifies vercel.json cron schedule for 08:00 AM Asia/Kolkata (02:30 UTC) and timezone calculations", () => {
    const vercelCfg = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), "vercel.json"), "utf8")
    ) as { crons: Array<{ path: string; schedule: string }> };

    expect(vercelCfg.crons).toContainEqual({
      path: "/api/cron/daily-job-search",
      schedule: "30 2 * * *",
    });
    expect(vercelCfg.crons).toContainEqual({
      path: "/api/cron/retry-and-catchup",
      schedule: "0 8 * * *",
    });

    // Next execution at 08:00 Asia/Kolkata given 01:00 UTC (06:30 IST) -> same day 02:30 UTC
    const beforeRun = new Date("2026-12-07T01:00:00Z");
    const nextIso = getNextScheduledExecution("08:00", "Asia/Kolkata", beforeRun);
    expect(nextIso).toBe("2026-12-07T02:30:00.000Z");
    expect(getZonedDateKey(beforeRun, "Asia/Kolkata")).toBe("2026-12-07");

    // DST check in America/New_York across March DST spring-forward boundary
    const nyWinter = getNextScheduledExecution("08:00", "America/New_York", new Date("2026-03-07T20:00:00Z"));
    expect(nyWinter).toBe("2026-03-08T12:00:00.000Z"); // EDT (UTC-4) started at 02:00 local -> 08:00 EDT = 12:00 UTC!
  });

  it("Test B2, C & D: schedules independent user tasks cleanly, isolates results & Telegram reports per user, prevents duplicates, and handles retries & catch-up", async () => {
    const supabase = createMockSupabase({
      profiles: [
        { id: "u-py", full_name: "Priya", email: "priya@ex.com", account_status: "active", onboarding_completed: true, automation_suspended: false },
        { id: "u-ux", full_name: "Rohan", email: "rohan@ex.com", account_status: "active", onboarding_completed: true, automation_suspended: false },
        { id: "u-inc", full_name: "Incomplete", email: "inc@ex.com", account_status: "active", onboarding_completed: false, automation_suspended: false },
      ],
      resumes: [
        {
          id: "r-py",
          user_id: "u-py",
          is_primary: true,
          structured_resume: {
            full_name: "Priya", email: "priya@ex.com", phone: "1",
            summary: "Python FastAPI Backend Developer",
            skills: ["Python", "FastAPI", "PostgreSQL"],
            experience: [], previous_companies: [], education: [{ institution: "IIT", degree: "B.Tech" }],
            certifications: [], projects: [], achievements: [], years_of_experience: 2,
          },
        },
        {
          id: "r-ux",
          user_id: "u-ux",
          is_primary: true,
          structured_resume: {
            full_name: "Rohan", email: "rohan@ex.com", phone: "2",
            summary: "UI/UX Product Designer",
            skills: ["Figma", "UI/UX", "Product Management"],
            experience: [], previous_companies: [], education: [{ institution: "NID", degree: "B.Des" }],
            certifications: [], projects: [], achievements: [], years_of_experience: 3,
          },
        },
      ],
      job_preferences: [
        { user_id: "u-py", job_titles: ["Python Developer"], skills: ["Python", "FastAPI"], agent_active: true, auto_search_enabled: true, remote_preference: "remote" },
        { user_id: "u-ux", job_titles: ["Product Designer"], skills: ["Figma", "UI/UX"], agent_active: true, auto_search_enabled: true, remote_preference: "remote" },
        { user_id: "u-inc", job_titles: ["Analyst"], skills: ["SQL"], agent_active: true, auto_search_enabled: true },
      ],
      telegram_connections: [
        { id: "tc-1", user_id: "u-py", telegram_chat_id: "101", connected: true, is_active: true },
        { id: "tc-2", user_id: "u-ux", telegram_chat_id: "202", connected: true, is_active: true },
      ],
      admin_settings: [
        { setting_key: "daily_scheduler", setting_value: { enabled: true, time: "08:00", timezone: "Asia/Kolkata", catchup_enabled: true } },
        { setting_key: "telegram_secrets", setting_value: { bot_token: encryptSecret("bot:123"), webhook_secret: encryptSecret("sec") } },
        { setting_key: "telegram_config", setting_value: { enabled: true, bot_username: "BenzwellBot" } },
      ],
    });

    const delivered: Array<{ chat_id: string | number; text: string }> = [];
    const tgFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const b = JSON.parse(String(init?.body || "{}"));
      delivered.push({ chat_id: b.chat_id, text: b.text });
      return new Response(JSON.stringify({ ok: true, result: { message_id: delivered.length } }), { status: 200 });
    }) as typeof fetch;

    const mixedAdapter: JobSourceAdapter = {
      sourceKey: "test_feed",
      displayName: "Test Feed",
      async search(q) {
        if (q.keywords.some((k) => k.toLowerCase().includes("python"))) {
          return {
            source: "test_feed",
            jobs: [{
              source: "test_feed", source_job_id: "py-1", title: "Python Backend Developer",
              company: "DataCo", description: "Python and FastAPI PostgreSQL microservices.",
              requirements: ["Python", "FastAPI"], location: "Remote", is_remote: true,
              job_type: "Full-time", application_url: "https://dataco.ex/py", application_method: "external_redirect",
            }],
          };
        }
        return {
          source: "test_feed",
          jobs: [{
            source: "test_feed", source_job_id: "ux-1", title: "Senior Product Designer",
            company: "DesignCo", description: "Lead Figma design systems and UI/UX flows.",
            requirements: ["Figma", "UI/UX"], location: "Remote", is_remote: true,
            job_type: "Full-time", application_url: "https://designco.ex/ux", application_method: "external_redirect",
          }],
        };
      },
    };

    // 1. Enqueue daily tasks (should mark u-inc as needs_setup, and create pending tasks for u-py & u-ux)
    const enq1 = await enqueueDailyDiscoveryTasks({ admin: supabase, scheduleDateOverride: "2026-12-07" });
    expect(enq1.eligibleUsersCount).toBe(2);
    expect(enq1.tasksCreatedCount).toBe(2);
    expect(enq1.needsSetupCount).toBe(1);

    // Duplicate enqueue for same date is skipped cleanly!
    const enqDup = await enqueueDailyDiscoveryTasks({ admin: supabase, scheduleDateOverride: "2026-12-07" });
    expect(enqDup.skipped).toBe(true);

    // Concurrent claim check: 2 workers claiming sequentially get distinct tasks, then null
    const c1 = await claimNextDiscoveryTask(supabase, "w1");
    const c2 = await claimNextDiscoveryTask(supabase, "w2");
    const c3 = await claimNextDiscoveryTask(supabase, "w3");
    expect(c1?.user_id).not.toBe(c2?.user_id);
    expect(c3).toBeNull();

    // Reset c1 & c2 to pending so processQueuedDiscoveryTasks processes both + sends Telegram reports
    await supabase.from("job_discovery_tasks").update({ status: "pending" }).in("status", ["processing"]);
    const proc = await processQueuedDiscoveryTasks({
      admin: supabase,
      adaptersOverride: [mixedAdapter],
      telegramFetchImpl: tgFetch,
    });

    expect(proc.completedCount).toBe(2);
    expect(proc.reportsSent).toBe(2);

    // Verify User Isolation in delivered Telegram messages!
    const priyaReport = delivered.find((d) => String(d.chat_id) === "101");
    const rohanReport = delivered.find((d) => String(d.chat_id) === "202");
    expect(priyaReport?.text).toContain("BENZWELL AI JOB HUNTER");
    expect(priyaReport?.text).toContain("Daily Job Search Report");
    expect(priyaReport?.text).toContain("DataCo");
    expect(priyaReport?.text).not.toContain("DesignCo");
    expect(rohanReport?.text).toContain("DesignCo");
    expect(rohanReport?.text).not.toContain("DataCo");

    // Missed schedule catch-up: check a past date with no run triggers catch-up once
    const catchup = await checkAndRunMissedDailyCatchup({
      admin: supabase,
      now: new Date("2026-12-08T05:00:00Z"), // 10:30 AM IST -> missed 08:00 IST run on 2026-12-08!
      adaptersOverride: [mixedAdapter],
      telegramFetchImpl: tgFetch,
    });
    expect(catchup.catchupTriggered).toBe(true);
    expect(catchup.enqueueResult?.scheduleDate).toBe("2026-12-08");
  });

  it("Test B3 & E: verifies cron auth fail-closed security, task retry exponential backoff, and unavailable-Telegram fallback", async () => {
    delete process.env.CRON_SECRET;
    delete process.env.WORKER_SHARED_SECRET;
    expect(isAuthorizedCronRequest(new Request("https://app.test/api/cron/daily-job-search", { headers: { authorization: "Bearer anything" } }))).toBe(false);

    process.env.CRON_SECRET = "prod-cron-secret-xyz";
    expect(isAuthorizedCronRequest(new Request("https://app.test/api/cron/daily-job-search"))).toBe(false);
    expect(isAuthorizedCronRequest(new Request("https://app.test/api/cron/daily-job-search", { headers: { authorization: "Bearer wrong" } }))).toBe(false);
    expect(isAuthorizedCronRequest(new Request("https://app.test/api/cron/daily-job-search", { headers: { authorization: "Bearer prod-cron-secret-xyz" } }))).toBe(true);
    expect(isAuthorizedCronRequest(new Request("https://app.test/api/cron/daily-job-search", { headers: { "x-cron-secret": "prod-cron-secret-xyz" } }))).toBe(true);

    // Retry backoff when discovery fails (missing resume throws during task run)
    const supabase = createMockSupabase({
      profiles: [{ id: "u-fail", full_name: "FailUser", account_status: "active", onboarding_completed: true }],
      resumes: [],
      job_preferences: [{ user_id: "u-fail", agent_active: true }],
      job_discovery_tasks: [
        {
          id: "t-retry",
          user_id: "u-fail",
          trigger_source: "vercel_cron",
          schedule_date: "2026-12-07",
          idempotency_key: "retry-test-1",
          status: "pending",
          retry_count: 0,
          max_retries: 2,
        },
      ],
      admin_settings: [
        { setting_key: "telegram_secrets", setting_value: { bot_token: encryptSecret("bot:123") } },
        { setting_key: "telegram_config", setting_value: { enabled: true, bot_username: "BenzwellBot" } },
      ],
    });

    const firstAttempt = await processQueuedDiscoveryTasks({ admin: supabase, sendReports: false });
    expect(firstAttempt.retriedCount).toBe(1);
    expect(supabase.db.job_discovery_tasks[0].status).toBe("retry_scheduled");
    expect(supabase.db.job_discovery_tasks[0].retry_count).toBe(1);

    // Fast-forward retry window and run final failing attempt -> transitions to failed
    supabase.db.job_discovery_tasks[0].next_retry_at = new Date(Date.now() - 1000).toISOString();
    const secondAttempt = await processQueuedDiscoveryTasks({ admin: supabase, sendReports: false });
    expect(secondAttempt.failedCount).toBe(1);
    expect(supabase.db.job_discovery_tasks[0].status).toBe("failed");

    // User without Telegram connection still gets report saved with delivery_status = unavailable
    const noTgRes = await sendDailyReportToUser("u-fail", "daily", { admin: supabase });
    expect(noTgRes.ok).toBe(false);
    expect(noTgRes.deliveryUnavailable).toBe(true);
    expect(supabase.db.telegram_reports).toHaveLength(1);
    expect(supabase.db.telegram_reports[0].delivery_status).toBe("unavailable");

    const reportText = await buildDailyReportForUser("u-fail", supabase, {
      failedCompletely: true,
      failureReason: "Upstream outage",
    });
    expect(reportText).toContain("Daily Job Discovery Failed");
    expect(reportText).toContain("Upstream outage");
  });

  it("includes migration 006 tables, indexes, and claim_next_discovery_task RPC", () => {
    const sql = fs.readFileSync(
      path.join(process.cwd(), "supabase", "migrations", "006_job_relevance_and_scheduler.sql"),
      "utf8"
    );
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.job_discovery_tasks");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.scheduler_runs");
    expect(sql).toContain("claim_next_discovery_task");
    expect(sql).toContain("FOR UPDATE SKIP LOCKED");
    expect(sql).toContain("matching_weights");
    expect(sql).toContain("daily_scheduler");
  });
});
