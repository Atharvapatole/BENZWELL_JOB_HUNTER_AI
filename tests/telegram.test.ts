import fs from "fs";
import path from "path";
import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { encryptSecret, hashToken } from "@/lib/crypto";
import {
  TELEGRAM_CONNECTED_CONFIRMATION_MESSAGE,
  TELEGRAM_TOKEN_TTL_MS,
  buildTelegramDeepLink,
  generateTelegramLinkToken,
  getTelegramConfig,
  invalidatePreviousTelegramTokens,
  processTelegramWebhookUpdate,
  sendDailyReportToUser,
  sendTelegramMessageWithRetry,
  verifyAndConnectTelegramToken,
  verifyTelegramWebhookSecret,
} from "@/lib/telegram/service";

interface TableRow extends Record<string, unknown> {
  id?: string;
}

/**
 * Lightweight in-memory Supabase query builder mock sufficient to exercise
 * Telegram token issuance, invalidation, verification, isolation, and reporting.
 */
function createInMemorySupabase(seed?: Partial<Record<string, TableRow[]>>) {
  const db: Record<string, TableRow[]> = {
    profiles: seed?.profiles ? [...seed.profiles] : [],
    job_preferences: seed?.job_preferences ? [...seed.job_preferences] : [],
    jobs: seed?.jobs ? [...seed.jobs] : [],
    job_matches: seed?.job_matches ? [...seed.job_matches] : [],
    applications: seed?.applications ? [...seed.applications] : [],
    telegram_connections: seed?.telegram_connections ? [...seed.telegram_connections] : [],
    telegram_link_tokens: seed?.telegram_link_tokens ? [...seed.telegram_link_tokens] : [],
    telegram_reports: seed?.telegram_reports ? [...seed.telegram_reports] : [],
    telegram_webhook_updates: seed?.telegram_webhook_updates ? [...seed.telegram_webhook_updates] : [],
    admin_settings: seed?.admin_settings ? [...seed.admin_settings] : [],
  };

  let idSeq = 1;

  function makeBuilder(table: string) {
    let op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
    let payload: unknown = null;
    let conflictCol = "id";
    const filters: Array<(r: TableRow) => boolean> = [];
    let orderCol: string | null = null;
    let orderAsc = true;
    let maxRows: number | null = null;

    const applyFilters = (rows: TableRow[]) =>
      rows.filter((row) => filters.every((fn) => fn(row)));

    const execute = async (): Promise<{
      data: unknown;
      error: { code?: string; message: string } | null;
    }> => {
      const rows = db[table] || [];

      if (op === "select") {
        let out = applyFilters(rows).map((r) => ({ ...r }));
        if (table === "job_matches") {
          out = out.map((m) => ({
            ...m,
            job: db.jobs.find((j) => j.id === m.job_id) || null,
          }));
        }
        if (table === "applications") {
          out = out.map((a) => ({
            ...a,
            job: db.jobs.find((j) => j.id === a.job_id) || null,
          }));
        }
        if (orderCol) {
          const col = orderCol;
          out.sort((a, b) => {
            const av = a[col] as string | number;
            const bv = b[col] as string | number;
            if (av === bv) return 0;
            return orderAsc ? (av > bv ? 1 : -1) : av < bv ? 1 : -1;
          });
        }
        if (maxRows !== null) out = out.slice(0, maxRows);
        return { data: out, error: null };
      }

      if (op === "insert") {
        const items = Array.isArray(payload) ? payload : [payload];
        const inserted: TableRow[] = [];
        for (const item of items) {
          const rec = { ...(item as TableRow) };
          if (table === "telegram_webhook_updates") {
            if (rows.some((r) => r.update_id === rec.update_id)) {
              return { data: null, error: { code: "23505", message: "duplicate key value" } };
            }
          }
          if (!rec.id && table !== "telegram_webhook_updates") {
            rec.id = `${table}-${idSeq++}`;
          }
          if (!rec.created_at) rec.created_at = new Date().toISOString();
          if (table === "telegram_reports" && !rec.sent_at) {
            rec.sent_at = new Date().toISOString();
          }
          rows.push(rec);
          inserted.push({ ...rec });
        }
        return { data: inserted, error: null };
      }

      if (op === "update") {
        const updated: TableRow[] = [];
        for (const row of rows) {
          if (filters.every((fn) => fn(row))) {
            Object.assign(row, payload as Record<string, unknown>);
            updated.push({ ...row });
          }
        }
        return { data: updated, error: null };
      }

      if (op === "upsert") {
        const rec = { ...(payload as TableRow) };
        const existingIdx = rows.findIndex((r) => r[conflictCol] === rec[conflictCol]);
        if (existingIdx >= 0) {
          rows[existingIdx] = { ...rows[existingIdx], ...rec };
          return { data: [{ ...rows[existingIdx] }], error: null };
        }
        if (!rec.id) rec.id = `${table}-${idSeq++}`;
        rows.push(rec);
        return { data: [{ ...rec }], error: null };
      }

      if (op === "delete") {
        db[table] = rows.filter((r) => !filters.every((fn) => fn(r)));
        return { data: [], error: null };
      }

      return { data: null, error: null };
    };

    const builder = {
      select() {
        return builder;
      },
      insert(data: unknown) {
        op = "insert";
        payload = data;
        return builder;
      },
      update(data: unknown) {
        op = "update";
        payload = data;
        return builder;
      },
      upsert(data: unknown, opts?: { onConflict?: string }) {
        op = "upsert";
        payload = data;
        conflictCol = opts?.onConflict || "id";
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
        orderCol = col;
        orderAsc = opts?.ascending !== false;
        return builder;
      },
      limit(n: number) {
        maxRows = n;
        return builder;
      },
      async maybeSingle() {
        const res = await execute();
        const arr = Array.isArray(res.data) ? res.data : [];
        return { data: arr[0] || null, error: res.error };
      },
      async single() {
        const res = await execute();
        const arr = Array.isArray(res.data) ? res.data : [];
        return {
          data: arr[0] || null,
          error: arr[0] ? res.error : res.error || { message: "Row not found" },
        };
      },
      then<TResult1 = unknown, TResult2 = never>(
        onfulfilled?: ((value: { data: unknown; error: { code?: string; message: string } | null }) => TResult1 | PromiseLike<TResult1>) | null,
        onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
      ) {
        return execute().then(onfulfilled ?? undefined, onrejected ?? undefined);
      },
    };

    return builder;
  }

  const client = {
    db,
    from(table: string) {
      return makeBuilder(table);
    },
    async rpc() {
      // Simulate RPC unavailable in mock so atomic TypeScript path is exercised directly
      return {
        data: null,
        error: { code: "PGRST202", message: "Could not find the function public.verify_and_connect_telegram" },
      };
    },
  };

  return client as unknown as SupabaseClient & { db: typeof db };
}

function makeFakeTelegramFetch(sentMessages: Array<{ chat_id: string | number; text: string }>) {
  return (async (_input: string | URL | Request, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (typeof body.text === "string") {
      sentMessages.push({ chat_id: body.chat_id, text: body.text });
    }
    return new Response(
      JSON.stringify({ ok: true, result: { message_id: sentMessages.length + 100 } }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }) as typeof fetch;
}

beforeAll(() => {
  process.env.APP_ENCRYPTION_KEY = "benzwell-test-encryption-key-32-chars!";
});

describe("BENZWELL AI Telegram Verification & Security", () => {
  it("generates cryptographically distinct BW- tokens, hashes safely, and formats deep links", () => {
    const t1 = generateTelegramLinkToken();
    const t2 = generateTelegramLinkToken();
    expect(t1).toMatch(/^BW-[A-Z2-9]{16}$/);
    expect(t2).toMatch(/^BW-[A-Z2-9]{16}$/);
    expect(t1).not.toBe(t2);
    expect(hashToken(t1)).not.toBe(t1);
    expect(buildTelegramDeepLink("@BenzwellJobBot", t1)).toBe(
      `https://t.me/BenzwellJobBot?start=${t1}`
    );
  });

  it("Test 1: verifies single-use token, stores connection with telegram_user_id, and replies with exact welcome text", async () => {
    const supabase = createInMemorySupabase({
      profiles: [{ id: "user-1", full_name: "Atharva", account_status: "active" }],
    });
    const sent: Array<{ chat_id: string | number; text: string }> = [];

    const rawToken = generateTelegramLinkToken();
    await supabase.from("telegram_link_tokens").insert({
      user_id: "user-1",
      token_hash: hashToken(rawToken),
      expires_at: new Date(Date.now() + TELEGRAM_TOKEN_TTL_MS).toISOString(),
      used_at: null,
    });

    const outcome = await processTelegramWebhookUpdate({
      admin: supabase,
      botToken: "123:test",
      fetchImpl: makeFakeTelegramFetch(sent),
      update: {
        update_id: 1001,
        message: {
          message_id: 1,
          text: `/start ${rawToken}`,
          chat: { id: 990011, type: "private" },
          from: { id: 770011, username: "atharva_tg", first_name: "Atharva" },
        },
      },
    });

    expect(outcome.action).toBe("verified_and_connected");
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toBe(TELEGRAM_CONNECTED_CONFIRMATION_MESSAGE);

    expect(supabase.db.telegram_connections).toHaveLength(1);
    expect(supabase.db.telegram_connections[0]).toMatchObject({
      user_id: "user-1",
      telegram_chat_id: "990011",
      telegram_user_id: "770011",
      telegram_username: "atharva_tg",
      connected: true,
      is_active: true,
    });
    expect(supabase.db.telegram_link_tokens[0].used_at).toBeTruthy();
  });

  it("Test 2: rejects unknown/invalid token cleanly without linking any account", async () => {
    const supabase = createInMemorySupabase({
      profiles: [{ id: "user-1", full_name: "Atharva", account_status: "active" }],
    });
    const sent: Array<{ chat_id: string | number; text: string }> = [];

    const outcome = await processTelegramWebhookUpdate({
      admin: supabase,
      botToken: "123:test",
      fetchImpl: makeFakeTelegramFetch(sent),
      update: {
        update_id: 1002,
        message: {
          text: "/start BW-FAKEINVALID00000",
          chat: { id: 990011 },
          from: { id: 770011 },
        },
      },
    });

    expect(outcome.action).toBe("token_invalid");
    expect(supabase.db.telegram_connections).toHaveLength(0);
    expect(sent[0].text).toContain("Invalid Connection Token");
  });

  it("Test 3: rejects expired token and does not connect user", async () => {
    const supabase = createInMemorySupabase({
      profiles: [{ id: "user-1", full_name: "Atharva", account_status: "active" }],
    });
    const sent: Array<{ chat_id: string | number; text: string }> = [];
    const expiredToken = generateTelegramLinkToken();

    await supabase.from("telegram_link_tokens").insert({
      user_id: "user-1",
      token_hash: hashToken(expiredToken),
      expires_at: new Date(Date.now() - 5000).toISOString(),
      used_at: null,
    });

    const outcome = await processTelegramWebhookUpdate({
      admin: supabase,
      botToken: "123:test",
      fetchImpl: makeFakeTelegramFetch(sent),
      update: {
        update_id: 1003,
        message: {
          text: `/start ${expiredToken}`,
          chat: { id: 990011 },
          from: { id: 770011 },
        },
      },
    });

    expect(outcome.action).toBe("token_expired");
    expect(supabase.db.telegram_connections).toHaveLength(0);
    expect(sent[0].text).toContain("Token Expired");
  });

  it("Test 4: rejects reused token and invalidates prior unused tokens when generating a new one", async () => {
    const supabase = createInMemorySupabase({
      profiles: [
        { id: "user-1", full_name: "User 1", account_status: "active" },
        { id: "user-2", full_name: "User 2", account_status: "active" },
      ],
    });
    const sent: Array<{ chat_id: string | number; text: string }> = [];

    const olderToken = generateTelegramLinkToken();
    await supabase.from("telegram_link_tokens").insert({
      user_id: "user-1",
      token_hash: hashToken(olderToken),
      expires_at: new Date(Date.now() + TELEGRAM_TOKEN_TTL_MS).toISOString(),
      used_at: null,
    });

    // Generating a new token must invalidate the older unused token
    await invalidatePreviousTelegramTokens(supabase, "user-1");

    const freshToken = generateTelegramLinkToken();
    await supabase.from("telegram_link_tokens").insert({
      user_id: "user-1",
      token_hash: hashToken(freshToken),
      expires_at: new Date(Date.now() + TELEGRAM_TOKEN_TTL_MS).toISOString(),
      used_at: null,
    });

    const oldAttempt = await verifyAndConnectTelegramToken({
      admin: supabase,
      rawToken: olderToken,
      chatId: "501",
      telegramUserId: "501",
      username: "u1",
      firstName: "U1",
    });
    expect(oldAttempt.status).toBe("already_used");

    // Fresh token works once
    const firstUse = await processTelegramWebhookUpdate({
      admin: supabase,
      botToken: "123:test",
      fetchImpl: makeFakeTelegramFetch(sent),
      update: {
        update_id: 1004,
        message: { text: `/start ${freshToken}`, chat: { id: 501 }, from: { id: 501 } },
      },
    });
    expect(firstUse.action).toBe("verified_and_connected");

    // Reusing the same fresh token on a new update ID fails cleanly
    const secondUse = await processTelegramWebhookUpdate({
      admin: supabase,
      botToken: "123:test",
      fetchImpl: makeFakeTelegramFetch(sent),
      update: {
        update_id: 1005,
        message: { text: `/start ${freshToken}`, chat: { id: 502 }, from: { id: 502 } },
      },
    });
    expect(secondUse.action).toBe("token_already_used");
  });

  it("Test 5 & 6: enforces two-user isolation and rejects linking one Telegram account to a second active BENZWELL user", async () => {
    const supabase = createInMemorySupabase({
      profiles: [
        { id: "user-A", full_name: "Alice", account_status: "active" },
        { id: "user-B", full_name: "Bob", account_status: "active" },
      ],
      jobs: [
        { id: "job-a", title: "Staff Backend Engineer", company: "Stripe", location: "Remote" },
        { id: "job-b", title: "Mobile Architect", company: "Linear", location: "SF" },
      ],
      job_matches: [
        { id: "m-a", user_id: "user-A", job_id: "job-a", match_score: 94, is_dream_company: true },
        { id: "m-b", user_id: "user-B", job_id: "job-b", match_score: 91, is_dream_company: false },
      ],
    });
    const sent: Array<{ chat_id: string | number; text: string }> = [];
    const fakeFetch = makeFakeTelegramFetch(sent);

    const tokenA = generateTelegramLinkToken();
    const tokenB = generateTelegramLinkToken();
    await supabase.from("telegram_link_tokens").insert([
      {
        user_id: "user-A",
        token_hash: hashToken(tokenA),
        expires_at: new Date(Date.now() + TELEGRAM_TOKEN_TTL_MS).toISOString(),
        used_at: null,
      },
      {
        user_id: "user-B",
        token_hash: hashToken(tokenB),
        expires_at: new Date(Date.now() + TELEGRAM_TOKEN_TTL_MS).toISOString(),
        used_at: null,
      },
    ]);

    // Connect Alice -> chat 111
    await processTelegramWebhookUpdate({
      admin: supabase,
      botToken: "123:test",
      fetchImpl: fakeFetch,
      update: {
        update_id: 2001,
        message: { text: `/start ${tokenA}`, chat: { id: 111 }, from: { id: 9111 } },
      },
    });

    // Attempt to connect Bob using Alice's Telegram account (chat 111) -> MUST REJECT
    const conflictOutcome = await processTelegramWebhookUpdate({
      admin: supabase,
      botToken: "123:test",
      fetchImpl: fakeFetch,
      update: {
        update_id: 2002,
        message: { text: `/start ${tokenB}`, chat: { id: 111 }, from: { id: 9111 } },
      },
    });
    expect(conflictOutcome.action).toBe("telegram_already_linked_other");

    // Connect Bob properly using chat 222
    const bobConnect = await processTelegramWebhookUpdate({
      admin: supabase,
      botToken: "123:test",
      fetchImpl: fakeFetch,
      update: {
        update_id: 2003,
        message: { text: `/start ${tokenB}`, chat: { id: 222 }, from: { id: 9222 } },
      },
    });
    expect(bobConnect.action).toBe("verified_and_connected");

    // Alice runs /jobs -> must only see Alice's Stripe match, never Bob's Linear match
    sent.length = 0;
    await processTelegramWebhookUpdate({
      admin: supabase,
      botToken: "123:test",
      fetchImpl: fakeFetch,
      update: { update_id: 2004, message: { text: "/jobs", chat: { id: 111 } } },
    });
    expect(sent[0].text).toContain("Stripe");
    expect(sent[0].text).not.toContain("Linear");
  });

  it("Test 7: disconnects cleanly while preserving reports, rejects unlinked commands, and allows reconnect", async () => {
    const supabase = createInMemorySupabase({
      profiles: [{ id: "user-1", full_name: "Alice", account_status: "active" }],
      telegram_connections: [
        {
          id: "conn-1",
          user_id: "user-1",
          telegram_chat_id: "333",
          telegram_user_id: "8333",
          connected: true,
          is_active: true,
        },
      ],
      telegram_reports: [
        {
          id: "rep-1",
          user_id: "user-1",
          report_type: "daily",
          report_content: "Past report",
          delivery_status: "sent",
        },
      ],
    });

    // Simulate disconnect
    await supabase
      .from("telegram_connections")
      .update({
        connected: false,
        is_active: false,
        telegram_chat_id: null,
        telegram_user_id: null,
        disconnected_at: new Date().toISOString(),
      })
      .eq("user_id", "user-1");

    // Reports preserved
    expect(supabase.db.telegram_reports).toHaveLength(1);

    // /status fails as unlinked
    const sent: Array<{ chat_id: string | number; text: string }> = [];
    const cmdRes = await processTelegramWebhookUpdate({
      admin: supabase,
      botToken: "123:test",
      fetchImpl: makeFakeTelegramFetch(sent),
      update: { update_id: 3001, message: { text: "/status", chat: { id: 333 } } },
    });
    expect(cmdRes.action).toBe("unlinked_command");

    // Reconnect with new token works seamlessly
    const newTok = generateTelegramLinkToken();
    await supabase.from("telegram_link_tokens").insert({
      user_id: "user-1",
      token_hash: hashToken(newTok),
      expires_at: new Date(Date.now() + TELEGRAM_TOKEN_TTL_MS).toISOString(),
      used_at: null,
    });
    const reconnectRes = await processTelegramWebhookUpdate({
      admin: supabase,
      botToken: "123:test",
      fetchImpl: makeFakeTelegramFetch(sent),
      update: {
        update_id: 3002,
        message: { text: `/start ${newTok}`, chat: { id: 333 }, from: { id: 8333 } },
      },
    });
    expect(reconnectRes.action).toBe("verified_and_connected");
    expect(supabase.db.telegram_connections[0].is_active).toBe(true);
  });

  it("Test 8: rejects missing or invalid webhook secret and deduplicates repeated update_ids", async () => {
    expect(verifyTelegramWebhookSecret(null, "super-secret-123").ok).toBe(false);
    expect(verifyTelegramWebhookSecret("wrong-secret", "super-secret-123").ok).toBe(false);
    expect(verifyTelegramWebhookSecret("super-secret-123", "").ok).toBe(false);
    expect(verifyTelegramWebhookSecret("super-secret-123", "super-secret-123").ok).toBe(true);

    const supabase = createInMemorySupabase({
      profiles: [{ id: "user-1", full_name: "Alice", account_status: "active" }],
    });
    const sent: Array<{ chat_id: string | number; text: string }> = [];
    const fakeFetch = makeFakeTelegramFetch(sent);

    const first = await processTelegramWebhookUpdate({
      admin: supabase,
      botToken: "123:test",
      fetchImpl: fakeFetch,
      update: { update_id: 4001, message: { text: "/help", chat: { id: 444 } } },
    });
    expect(first.action).toBe("help");

    // Same update_id delivered again -> deduplicated!
    const dup = await processTelegramWebhookUpdate({
      admin: supabase,
      botToken: "123:test",
      fetchImpl: fakeFetch,
      update: { update_id: 4001, message: { text: "/help", chat: { id: 444 } } },
    });
    expect(dup.action).toBe("duplicate_update_ignored");
    expect(sent).toHaveLength(1);
  });

  it("Test 9: sends daily report once per UTC day with transient retry recovery", async () => {
    const supabase = createInMemorySupabase({
      profiles: [{ id: "user-1", full_name: "Alice", account_status: "active" }],
      job_preferences: [{ user_id: "user-1", agent_active: true }],
      telegram_connections: [
        {
          id: "c1",
          user_id: "user-1",
          telegram_chat_id: "555",
          connected: true,
          is_active: true,
        },
      ],
      admin_settings: [
        {
          setting_key: "telegram_secrets",
          setting_value: {
            bot_token: encryptSecret("123:bot-token"),
            webhook_secret: encryptSecret("sec-123"),
          },
        },
        {
          setting_key: "telegram_config",
          setting_value: {
            enabled: true,
            bot_username: "BenzwellBot",
            webhook_configured: true,
          },
        },
      ],
    });

    // Regression verify: getTelegramConfig reads split telegram_secrets + telegram_config cleanly
    const cfg = await getTelegramConfig(supabase);
    expect(cfg.botToken).toBe("123:bot-token");
    expect(cfg.webhookSecret).toBe("sec-123");
    expect(cfg.botUsername).toBe("BenzwellBot");

    // Transient 429 on first attempt, 200 OK on retry
    let attempts = 0;
    const flakyFetch = (async () => {
      attempts++;
      if (attempts === 1) {
        return new Response(
          JSON.stringify({ ok: false, error_code: 429, description: "Too Many Requests" }),
          { status: 429, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({ ok: true, result: { message_id: 888 } }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    const firstReport = await sendDailyReportToUser("user-1", "daily", {
      admin: supabase,
      fetchImpl: flakyFetch,
    });
    expect(firstReport.ok).toBe(true);
    expect(attempts).toBe(2);
    expect(supabase.db.telegram_reports).toHaveLength(1);

    // Same-day duplicate daily report is skipped cleanly
    const secondReport = await sendDailyReportToUser("user-1", "daily", {
      admin: supabase,
      fetchImpl: flakyFetch,
    });
    expect(secondReport.ok).toBe(true);
    expect(secondReport.skippedDuplicate).toBe(true);
    expect(attempts).toBe(2);

    // Direct retry helper respects maxRetries
    let failCount = 0;
    const alwaysFailFetch = (async () => {
      failCount++;
      return new Response(
        JSON.stringify({ ok: false, error_code: 502, description: "Bad Gateway" }),
        { status: 502, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    const failed = await sendTelegramMessageWithRetry("123:bot", "555", "hi", "HTML", {
      maxRetries: 2,
      baseDelayMs: 2,
      fetchImpl: alwaysFailFetch,
    });
    expect(failed.ok).toBe(false);
    expect(failCount).toBe(3);
  });

  it("includes migration 005 with telegram_user_id, partial unique indexes, and verify_and_connect_telegram RPC", () => {
    const sqlPath = path.join(
      process.cwd(),
      "supabase",
      "migrations",
      "005_telegram_verification.sql"
    );
    const sql = fs.readFileSync(sqlPath, "utf8");
    expect(sql).toContain("telegram_user_id");
    expect(sql).toContain("idx_telegram_connections_active_chat");
    expect(sql).toContain("idx_telegram_connections_active_tg_user");
    expect(sql).toContain("verify_and_connect_telegram");
  });
});
