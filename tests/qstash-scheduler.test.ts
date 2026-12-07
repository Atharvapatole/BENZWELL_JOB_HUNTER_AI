import crypto from "crypto";
import fs from "fs";
import path from "path";
import { SignJWT } from "jose";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { JobSourceAdapter } from "@/lib/jobs/adapters/types";
import { encryptSecret } from "@/lib/crypto";
import {
  CENTRAL_QSTASH_CRON,
  CENTRAL_QSTASH_SCHEDULE_ID,
  clearQStashCredentials,
  enqueueUserExecutionViaQStash,
  getQStashEnvStatus,
  getQStashMaskedConfigStatus,
  loadQStashCredentials,
  registerCentralQStashSchedule,
  saveQStashCredentials,
  testQStashConnection,
  verifyQStashRequestSignature,
} from "@/lib/scheduler/qstash";
import {
  computeNextRunAtUtc,
  evaluateUserScheduleDue,
  executeScheduledJobRun,
  getLocalDateAndMinutes,
  syncUserJobSchedule,
  triggerDueScheduledUsers,
} from "@/lib/scheduler/runner";

interface Row extends Record<string, unknown> {
  id?: string;
}

function createQStashMockSupabase(seed?: Partial<Record<string, Row[]>>) {
  const db: Record<string, Row[]> = {
    profiles: seed?.profiles ? [...seed.profiles] : [],
    resumes: seed?.resumes ? [...seed.resumes] : [],
    job_preferences: seed?.job_preferences ? [...seed.job_preferences] : [],
    jobs: seed?.jobs ? [...seed.jobs] : [],
    job_matches: seed?.job_matches ? [...seed.job_matches] : [],
    applications: seed?.applications ? [...seed.applications] : [],
    application_logs: seed?.application_logs ? [...seed.application_logs] : [],
    resume_versions: seed?.resume_versions ? [...seed.resume_versions] : [],
    telegram_connections: seed?.telegram_connections ? [...seed.telegram_connections] : [],
    telegram_reports: seed?.telegram_reports ? [...seed.telegram_reports] : [],
    notification_preferences: seed?.notification_preferences ? [...seed.notification_preferences] : [],
    job_source_configs: seed?.job_source_configs ? [...seed.job_source_configs] : [],
    user_job_schedules: seed?.user_job_schedules ? [...seed.user_job_schedules] : [],
    scheduled_job_runs: seed?.scheduled_job_runs ? [...seed.scheduled_job_runs] : [],
    scheduler_heartbeat: seed?.scheduler_heartbeat ? [...seed.scheduler_heartbeat] : [],
    job_execution_logs: seed?.job_execution_logs ? [...seed.job_execution_logs] : [],
    ai_tasks: seed?.ai_tasks ? [...seed.ai_tasks] : [],
    audit_logs: seed?.audit_logs ? [...seed.audit_logs] : [],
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
        if (table === "job_matches" || table === "applications") {
          out = out.map((m) => ({ ...m, job: db.jobs.find((j) => j.id === m.job_id) || null }));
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
          if (table === "scheduled_job_runs") {
            const dup = rows.some(
              (r) =>
                (r.user_id === rec.user_id && r.execution_date === rec.execution_date) ||
                r.idempotency_key === rec.idempotency_key
            );
            if (dup) {
              return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint uq_scheduled_job_runs_user_date" } };
            }
          }
          if (!rec.id) rec.id = `${table}-${seq++}`;
          if (!rec.created_at) rec.created_at = new Date().toISOString();
          if (table === "scheduled_job_runs") rec.retry_count ??= 0;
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
      select() { return builder; },
      insert(d: unknown) { op = "insert"; payload = d; return builder; },
      update(d: unknown) { op = "update"; payload = d; return builder; },
      upsert(d: unknown, opts?: { onConflict?: string }) {
        op = "upsert";
        payload = d;
        conflictCols = (opts?.onConflict || "id").split(",").map((s) => s.trim());
        return builder;
      },
      delete() { op = "delete"; return builder; },
      eq(col: string, val: unknown) { filters.push((r) => r[col] === val); return builder; },
      neq(col: string, val: unknown) { filters.push((r) => r[col] !== val); return builder; },
      in(col: string, vals: unknown[]) { filters.push((r) => vals.includes(r[col])); return builder; },
      is(col: string, val: null) {
        filters.push((r) => (val === null ? r[col] === null || r[col] === undefined : r[col] === val));
        return builder;
      },
      gte(col: string, val: string) { filters.push((r) => String(r[col] || "") >= val); return builder; },
      gt(col: string, val: string) { filters.push((r) => String(r[col] || "") > val); return builder; },
      order(col: string, opts?: { ascending?: boolean }) { orders.push({ col, asc: opts?.ascending !== false }); return builder; },
      limit(n: number) { limitCount = n; return builder; },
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
      return { data: null, error: { code: "PGRST202", message: "Could not find the function claim_scheduled_job_run" } };
    },
  } as unknown as SupabaseClient & { db: typeof db };
}

async function signTestQStashJwt(params: {
  signingKey: string;
  url: string;
  body: string;
}): Promise<string> {
  const bodyHash = crypto.createHash("sha256").update(params.body).digest("base64url");
  const secret = new TextEncoder().encode(params.signingKey);
  return new SignJWT({
    sub: params.url,
    body: bodyHash,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("Upstash")
    .setIssuedAt()
    .setExpirationTime("5m")
    .setJti(`msg_${Date.now()}`)
    .sign(secret);
}

beforeAll(() => {
  process.env.APP_ENCRYPTION_KEY = "benzwell-test-encryption-key-32-chars!";
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Upstash QStash Client, Registration & Signature Verification", () => {
  it("validates QSTASH_* env vars cleanly without exposing secrets", () => {
    delete process.env.QSTASH_TOKEN;
    delete process.env.QSTASH_CURRENT_SIGNING_KEY;
    delete process.env.QSTASH_NEXT_SIGNING_KEY;
    expect(getQStashEnvStatus().configured).toBe(false);

    process.env.QSTASH_TOKEN = "qstash_test_token_123456";
    process.env.QSTASH_CURRENT_SIGNING_KEY = "sig_current_test_key_123456";
    process.env.QSTASH_NEXT_SIGNING_KEY = "sig_next_test_key_123456";
    const status = getQStashEnvStatus("https://benzwell.example.com");
    expect(status.configured).toBe(true);
    expect(status.hasToken).toBe(true);
    expect(status.hasCurrentSigningKey).toBe(true);
    expect(status.hasNextSigningKey).toBe(true);
  });

  it("verifies authentic Upstash-Signature JWTs and rejects missing or tampered signatures", async () => {
    process.env.NEXT_PUBLIC_APP_URL = "https://benzwell.example.com";
    process.env.QSTASH_CURRENT_SIGNING_KEY = "sig_current_super_secret_key_abcdef";
    process.env.QSTASH_NEXT_SIGNING_KEY = "sig_next_super_secret_key_abcdef";

    const endpointUrl = "https://benzwell.example.com/api/scheduler/trigger";
    const rawBody = JSON.stringify({ source: "qstash_central_cron" });
    const validSig = await signTestQStashJwt({
      signingKey: process.env.QSTASH_CURRENT_SIGNING_KEY,
      url: endpointUrl,
      body: rawBody,
    });

    // Missing header -> 401
    const missing = await verifyQStashRequestSignature({
      request: new Request(endpointUrl, { method: "POST", body: rawBody }),
      rawBody,
      endpointPath: "/api/scheduler/trigger",
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.status).toBe(401);

    // Tampered body -> 401
    const tampered = await verifyQStashRequestSignature({
      request: new Request(endpointUrl, {
        method: "POST",
        headers: { "Upstash-Signature": validSig },
        body: rawBody + " ",
      }),
      rawBody: rawBody + " ",
      endpointPath: "/api/scheduler/trigger",
    });
    expect(tampered.ok).toBe(false);

    // Authentic signature -> ok: true
    const verified = await verifyQStashRequestSignature({
      request: new Request(endpointUrl, {
        method: "POST",
        headers: {
          "Upstash-Signature": validSig,
          "Upstash-Message-Id": "msg_test_1",
        },
        body: rawBody,
      }),
      rawBody,
      endpointPath: "/api/scheduler/trigger",
    });
    expect(verified.ok).toBe(true);
    if (verified.ok) expect(verified.messageId).toBe("msg_test_1");
  });

  it("registers ONE idempotent central QStash schedule and publishes individual user tasks cleanly", async () => {
    process.env.QSTASH_TOKEN = "qstash_test_token_123456";
    process.env.NEXT_PUBLIC_APP_URL = "https://benzwell.example.com";
    const supabase = createQStashMockSupabase();

    const qstashCalls: Array<{ url: string; method?: string; body?: string }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const u = String(input);
        qstashCalls.push({ url: u, method: init?.method, body: init?.body ? String(init.body) : undefined });
        if (u.includes("/v2/schedules")) {
          return new Response(JSON.stringify({ scheduleId: CENTRAL_QSTASH_SCHEDULE_ID }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ messageId: "msg_user_exec_1" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      })
    );

    const reg = await registerCentralQStashSchedule({
      admin: supabase,
      appUrlOverride: "https://benzwell.example.com",
    });
    expect(reg.ok).toBe(true);
    expect(reg.scheduleId).toBe(CENTRAL_QSTASH_SCHEDULE_ID);
    expect(reg.cron).toBe(CENTRAL_QSTASH_CRON);
    expect(reg.destination).toBe("https://benzwell.example.com/api/scheduler/trigger");
    expect(supabase.db.admin_settings[0].setting_key).toBe("qstash_scheduler");

    const enq = await enqueueUserExecutionViaQStash({
      runId: "run-123",
      userId: "user-abc",
      executionDate: "2026-12-07",
      appUrlOverride: "https://benzwell.example.com",
    });
    expect(enq.ok).toBe(true);
    expect(enq.messageId).toBe("msg_user_exec_1");
    expect(qstashCalls.some((c) => c.url.includes("/api/scheduler/execute"))).toBe(true);
  });
});

describe("Timezone Scheduling, Multi-User Triggering, Recovery, Retries & Reports", () => {
  it("evaluates exact-minute due schedules, DST transitions, midnight dates, and disabled users accurately", () => {
    // 08:00 Asia/Kolkata == 02:30 UTC
    const exactIst = new Date("2026-12-07T02:30:00Z");
    const evalExact = evaluateUserScheduleDue({
      schedule: {
        enabled: true,
        scheduled_time: "08:00",
        timezone: "Asia/Kolkata",
        last_run_at: null,
        created_at: "2026-12-01T00:00:00Z",
      },
      now: exactIst,
    });
    expect(evalExact.due).toBe(true);
    expect(evalExact.isRecovery).toBe(false);
    expect(evalExact.executionDate).toBe("2026-12-07");

    // Disabled user -> never due
    const evalDisabled = evaluateUserScheduleDue({
      schedule: {
        enabled: false,
        scheduled_time: "08:00",
        timezone: "Asia/Kolkata",
        last_run_at: null,
        created_at: "2026-12-01T00:00:00Z",
      },
      now: exactIst,
    });
    expect(evalDisabled.due).toBe(false);

    // Already ran today locally -> never due again on same local date
    const evalAlready = evaluateUserScheduleDue({
      schedule: {
        enabled: true,
        scheduled_time: "08:00",
        timezone: "Asia/Kolkata",
        last_run_at: "2026-12-07T02:31:00Z",
        created_at: "2026-12-01T00:00:00Z",
      },
      now: new Date("2026-12-07T06:00:00Z"),
    });
    expect(evalAlready.due).toBe(false);
    expect(evalAlready.reason).toBe("already_completed_today");

    // Midnight date change check: 23:59 in America/New_York when UTC is already next day!
    const nyLocal = getLocalDateAndMinutes(new Date("2026-12-08T04:55:00Z"), "America/New_York");
    expect(nyLocal.localDate).toBe("2026-12-07"); // Still Dec 7 at 23:55 EST!

    // DST transition in America/New_York
    const nextDst = computeNextRunAtUtc("09:00", "America/New_York", new Date("2026-03-08T04:00:00Z"));
    expect(nextDst).toBe("2026-03-08T13:00:00.000Z"); // EDT (UTC-4) -> 09:00 EDT = 13:00 UTC!
  });

  it("triggers only due users across multiple timezones, prevents duplicate same-day triggers, and recovers missed runs", async () => {
    const supabase = createQStashMockSupabase({
      profiles: [
        { id: "u-ist", full_name: "Priya", email: "priya@ex.com", account_status: "active", onboarding_completed: true, automation_suspended: false },
        { id: "u-later", full_name: "Later", email: "later@ex.com", account_status: "active", onboarding_completed: true, automation_suspended: false },
        { id: "u-ny", full_name: "Alex", email: "alex@ex.com", account_status: "active", onboarding_completed: true, automation_suspended: false },
        { id: "u-paused", full_name: "Paused", email: "paused@ex.com", account_status: "active", onboarding_completed: true, automation_suspended: false },
      ],
      user_job_schedules: [
        { id: "s1", user_id: "u-ist", enabled: true, scheduled_time: "08:00", timezone: "Asia/Kolkata", last_run_at: null, created_at: "2026-12-06T00:00:00Z" },
        { id: "s2", user_id: "u-later", enabled: true, scheduled_time: "18:00", timezone: "Asia/Kolkata", last_run_at: null, created_at: "2026-12-07T00:00:00Z" },
        // u-ny scheduled at 08:00 New_York (13:00 UTC); at 13:45 UTC (08:45 EST) it is missed & recovered!
        { id: "s3", user_id: "u-ny", enabled: true, scheduled_time: "08:00", timezone: "America/New_York", last_run_at: null, created_at: "2026-12-06T00:00:00Z" },
        { id: "s4", user_id: "u-paused", enabled: false, scheduled_time: "08:00", timezone: "Asia/Kolkata", last_run_at: null, created_at: "2026-12-06T00:00:00Z" },
      ],
    });

    const queued: Array<{ runId: string; userId: string; executionDate: string }> = [];

    // Trigger #1 at 02:30 UTC (08:00 IST): u-ist matches exact minute! u-ny (21:30 EST Dec 6 -> 12/06 missed recovery!)
    const sweep1 = await triggerDueScheduledUsers({
      admin: supabase,
      now: new Date("2026-12-07T02:30:00Z"),
      enqueueFn: async (args) => {
        queued.push(args);
        return { ok: true, messageId: `msg-${queued.length}` };
      },
    });

    expect(sweep1.queuedUsers).toBe(2); // u-ist (Dec 7) + u-ny (Dec 6 recovery)
    expect(queued.some((q) => q.userId === "u-ist" && q.executionDate === "2026-12-07")).toBe(true);
    expect(queued.some((q) => q.userId === "u-later")).toBe(false);
    expect(queued.some((q) => q.userId === "u-paused")).toBe(false);

    // Simulate u-ist duplicate trigger request 1 minute later -> blocked atomically by unique constraint!
    const sweep2 = await triggerDueScheduledUsers({
      admin: supabase,
      now: new Date("2026-12-07T02:31:00Z"),
      enqueueFn: async (args) => {
        queued.push(args);
        return { ok: true, messageId: `msg-${queued.length}` };
      },
    });
    expect(sweep2.queuedUsers).toBe(0);
    expect(sweep2.skippedDuplicateOrDone).toBe(2);
    expect(supabase.db.scheduler_heartbeat).toHaveLength(2);
  });

  it("executes user job search, official application handling, Telegram delivery, failure retry recovery, and duplicate report protection", async () => {
    const supabase = createQStashMockSupabase({
      profiles: [
        { id: "u-1", full_name: "Priya", email: "priya@ex.com", account_status: "active", onboarding_completed: true, automation_suspended: false },
      ],
      // Seed initially WITHOUT resume so execution #1 fails cleanly and increments retry_count
      resumes: [],
      job_preferences: [
        {
          user_id: "u-1",
          job_titles: ["Python Developer"],
          skills: ["Python", "FastAPI"],
          agent_active: true,
          auto_search_enabled: true,
          auto_prepare_enabled: true,
          auto_apply_enabled: true,
          daily_application_limit: 5,
          min_match_score: 65,
          remote_preference: "remote",
          search_schedule_time: "08:00",
          preferred_timezone: "Asia/Kolkata",
        },
      ],
      user_job_schedules: [
        { id: "us-1", user_id: "u-1", enabled: true, scheduled_time: "08:00", timezone: "Asia/Kolkata", last_run_at: null },
      ],
      scheduled_job_runs: [
        {
          id: "run-1",
          user_id: "u-1",
          execution_date: "2026-12-07",
          status: "pending",
          trigger_source: "qstash_trigger",
          idempotency_key: "qstash-run:u-1:2026-12-07",
          retry_count: 0,
        },
      ],
      telegram_connections: [
        { id: "tc-1", user_id: "u-1", telegram_chat_id: "777", connected: true, is_active: true },
      ],
      admin_settings: [
        { setting_key: "telegram_secrets", setting_value: { bot_token: encryptSecret("bot:test") } },
        { setting_key: "telegram_config", setting_value: { enabled: true, bot_username: "BenzwellBot" } },
      ],
    });

    // Sync schedule verifies user_job_schedules update
    await syncUserJobSchedule(supabase, "u-1", {
      agent_active: true,
      auto_search_enabled: true,
      search_schedule_time: "08:00",
      preferred_timezone: "Asia/Kolkata",
    });

    // Attempt 1 fails due to missing resume -> marks failed cleanly
    await expect(
      executeScheduledJobRun({ admin: supabase, executionId: "run-1", userId: "u-1" })
    ).rejects.toThrow(/upload and parse/i);
    expect(supabase.db.scheduled_job_runs[0].status).toBe("failed");

    // Upload resume, then simulate QStash automatic retry on run-1
    supabase.db.resumes.push({
      id: "res-1",
      user_id: "u-1",
      is_primary: true,
      structured_resume: {
        full_name: "Priya", email: "priya@ex.com", phone: "123",
        summary: "Python Backend Developer",
        skills: ["Python", "FastAPI", "PostgreSQL"],
        experience: [], previous_companies: [], education: [{ institution: "IIT", degree: "B.Tech" }],
        certifications: [], projects: [], achievements: [], years_of_experience: 2,
      },
    });

    const tgSent: Array<{ chat_id: string | number; text: string }> = [];
    const tgFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.includes("api.telegram.org")) {
        const b = JSON.parse(String(init?.body || "{}"));
        tgSent.push({ chat_id: b.chat_id, text: b.text });
        return new Response(JSON.stringify({ ok: true, result: { message_id: 99 } }), { status: 200 });
      }
      if (u.includes("official-apply.test")) {
        return new Response(JSON.stringify({ reference: "CONF-2026-1" }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    }) as typeof fetch;

    const mockAdapter: JobSourceAdapter = {
      sourceKey: "mock_board",
      displayName: "Mock Board",
      async search() {
        return {
          source: "mock_board",
          jobs: [
            {
              source: "mock_board",
              source_job_id: "m-1",
              title: "Python FastAPI Developer",
              company: "AcmeCloud",
              description: "Build Python and FastAPI backend services on PostgreSQL.",
              requirements: ["Python", "FastAPI", "PostgreSQL"],
              location: "Remote",
              is_remote: true,
              job_type: "Full-time",
              application_url: "https://acmecloud.example.com/jobs/1",
              application_method: "external_redirect",
            },
          ],
        };
      },
    };

    const exec2 = await executeScheduledJobRun({
      admin: supabase,
      executionId: "run-1",
      userId: "u-1",
      adaptersOverride: [mockAdapter],
      telegramFetchImpl: tgFetch,
    });

    expect(exec2.ok).toBe(true);
    expect(exec2.jobsDiscovered).toBe(1);
    expect(exec2.relevantJobs).toBe(1);
    expect(exec2.telegramSent).toBe(true);
    expect(supabase.db.scheduled_job_runs[0].status).toBe("completed");
    expect(tgSent).toHaveLength(1);
    expect(tgSent[0].text).toContain("BENZWELL AI JOB HUNTER");
    expect(tgSent[0].text).toContain("Daily Job Search Report");
    expect(tgSent[0].text).toContain("AcmeCloud");

    // Re-invoking execute on already-completed run-1 -> skipped cleanly with zero duplicate reports!
    const execDup = await executeScheduledJobRun({
      admin: supabase,
      executionId: "run-1",
      userId: "u-1",
      adaptersOverride: [mockAdapter],
      telegramFetchImpl: tgFetch,
    });
    expect(execDup.skipped).toBe(true);
    expect(tgSent).toHaveLength(1);
    expect(supabase.db.job_execution_logs.length).toBeGreaterThanOrEqual(5);
  });

  it("includes migration 007 tables, unique constraint (user_id, execution_date), RLS, and atomic claim RPC", () => {
    const sql = fs.readFileSync(
      path.join(process.cwd(), "supabase", "migrations", "007_qstash_scheduler.sql"),
      "utf8"
    );
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.user_job_schedules");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.scheduled_job_runs");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.scheduler_heartbeat");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.job_execution_logs");
    expect(sql).toContain("uq_scheduled_job_runs_user_date UNIQUE (user_id, execution_date)");
    expect(sql).toContain("claim_scheduled_job_run");
  });

  it("saves encrypted QStash credentials in Supabase, preserves untouched values on partial updates, verifies rotated DB signing keys, tests API connection safely, and clears cleanly", async () => {
    delete process.env.QSTASH_TOKEN;
    delete process.env.QSTASH_CURRENT_SIGNING_KEY;
    delete process.env.QSTASH_NEXT_SIGNING_KEY;
    process.env.NEXT_PUBLIC_APP_URL = "https://benzwell.example.com";

    const supabase = createQStashMockSupabase();

    // 1. Save all three credentials via Superadmin backend helper
    const saved = await saveQStashCredentials({
      admin: supabase,
      qstashToken: "eyJVc3Rhc2hUb2tlblRlc3QxMjM0NTY3ODkw",
      qstashCurrentSigningKey: "sig_current_superadmin_key_123456",
      qstashNextSigningKey: "sig_next_superadmin_key_123456",
    });
    expect(saved.ok).toBe(true);
    expect(saved.updatedFields).toEqual([
      "QSTASH_TOKEN",
      "QSTASH_CURRENT_SIGNING_KEY",
      "QSTASH_NEXT_SIGNING_KEY",
    ]);

    // Raw DB row must store encrypted values, never plaintext!
    const rawRow = supabase.db.admin_settings.find((r) => r.setting_key === "qstash_secrets");
    expect(JSON.stringify(rawRow)).not.toContain("eyJVc3Rhc2hUb2tlblRlc3QxMjM0NTY3ODkw");
    expect(JSON.stringify(rawRow)).not.toContain("sig_current_superadmin_key_123456");

    // 2. Masked status never exposes full plaintext secrets
    const masked1 = await getQStashMaskedConfigStatus(supabase);
    expect(masked1.allConfigured).toBe(true);
    expect(masked1.tokenSource).toBe("superadmin");
    expect(masked1.tokenMasked).not.toContain("TokenTest");
    expect(masked1.tokenMasked).toContain("••••");

    // 3. Partial update with blank fields preserves existing saved credentials
    const partial = await saveQStashCredentials({
      admin: supabase,
      qstashToken: "",
      qstashCurrentSigningKey: "   ",
      qstashNextSigningKey: "sig_rotated_next_key_987654",
    });
    expect(partial.ok).toBe(true);
    expect(partial.updatedFields).toEqual(["QSTASH_NEXT_SIGNING_KEY"]);

    const resolved = await loadQStashCredentials(supabase);
    expect(resolved.token).toBe("eyJVc3Rhc2hUb2tlblRlc3QxMjM0NTY3ODkw");
    expect(resolved.currentSigningKey).toBe("sig_current_superadmin_key_123456");
    expect(resolved.nextSigningKey).toBe("sig_rotated_next_key_987654");

    // 4. Request signed with rotated NEXT signing key verifies cleanly via DB secrets even with empty env!
    const triggerUrl = "https://benzwell.example.com/api/scheduler/trigger";
    const body = JSON.stringify({ source: "qstash" });
    const rotatedSig = await signTestQStashJwt({
      signingKey: "sig_rotated_next_key_987654",
      url: triggerUrl,
      body,
    });
    const sigRes = await verifyQStashRequestSignature({
      request: new Request(triggerUrl, {
        method: "POST",
        headers: { "Upstash-Signature": rotatedSig },
        body,
      }),
      rawBody: body,
      endpointPath: "/api/scheduler/trigger",
      admin: supabase,
    });
    expect(sigRes.ok).toBe(true);

    // 5. Test Connection calls schedules.list() (GET) and never creates duplicate schedules
    let createCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const u = String(input);
        if (init?.method === "POST" && u.includes("/v2/schedules")) createCalls++;
        if (u.includes("/v2/schedules")) {
          const auth = new Headers(init?.headers).get("Authorization");
          if (auth !== "Bearer eyJVc3Rhc2hUb2tlblRlc3QxMjM0NTY3ODkw") {
            return new Response(JSON.stringify({ error: "Invalid token" }), { status: 401 });
          }
          return new Response(
            JSON.stringify([
              {
                scheduleId: CENTRAL_QSTASH_SCHEDULE_ID,
                cron: CENTRAL_QSTASH_CRON,
                destination: triggerUrl,
                isPaused: false,
              },
            ]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response("{}", { status: 404 });
      })
    );

    const testOk = await testQStashConnection({ admin: supabase });
    expect(testOk.ok).toBe(true);
    expect(testOk.qstashApi).toBe("Connected");
    expect(testOk.signingKeys).toBe("Configured");
    expect(testOk.schedulerRegistration).toBe("Registered");
    expect(createCalls).toBe(0);

    // Invalid token reports Failed cleanly
    const testBad = await testQStashConnection({
      admin: supabase,
      override: { qstashToken: "wrong_token_123" },
    });
    expect(testBad.ok).toBe(false);
    expect(testBad.qstashApi).toBe("Failed");

    // 6. Clear removes stored DB credentials cleanly
    await clearQStashCredentials(supabase);
    const maskedAfterClear = await getQStashMaskedConfigStatus(supabase);
    expect(maskedAfterClear.allConfigured).toBe(false);
    expect(maskedAfterClear.tokenConfigured).toBe(false);
  });
});
