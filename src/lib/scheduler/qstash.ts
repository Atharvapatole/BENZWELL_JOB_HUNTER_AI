import { Client, Receiver } from "@upstash/qstash";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptSecret, encryptSecret, maskSecret } from "@/lib/crypto";
import { getPublicEnv, getServerEnv } from "@/lib/env";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export const CENTRAL_QSTASH_SCHEDULE_ID = "benzwell-central-daily-trigger";
export const CENTRAL_QSTASH_CRON = "* * * * *";

export type CredentialSource = "superadmin" | "env" | "none";

export interface QStashEnvStatus {
  configured: boolean;
  hasToken: boolean;
  hasCurrentSigningKey: boolean;
  hasNextSigningKey: boolean;
  appUrl: string;
}

export interface ResolvedQStashCredentials {
  token: string;
  currentSigningKey: string;
  nextSigningKey: string;
  tokenSource: CredentialSource;
  currentKeySource: CredentialSource;
  nextKeySource: CredentialSource;
}

export interface MaskedQStashCredentials {
  allConfigured: boolean;
  tokenConfigured: boolean;
  tokenMasked: string;
  tokenSource: CredentialSource;
  currentKeyConfigured: boolean;
  currentKeyMasked: string;
  currentKeySource: CredentialSource;
  nextKeyConfigured: boolean;
  nextKeyMasked: string;
  nextKeySource: CredentialSource;
}

export interface QStashConnectionTestResult {
  ok: boolean;
  qstashApi: "Connected" | "Failed";
  signingKeys: "Configured" | "Partial" | "Missing";
  schedulerRegistration: "Registered" | "Not Registered";
  lastConnectionTest: string;
  scheduleId: string | null;
  scheduleCount: number;
  error: string | null;
}

export function getQStashEnvStatus(appUrlOverride?: string): QStashEnvStatus {
  const env = getServerEnv();
  const appUrl = (appUrlOverride || getPublicEnv().NEXT_PUBLIC_APP_URL || "http://localhost:3000")
    .trim()
    .replace(/\/$/, "");

  const hasToken = Boolean(env.QSTASH_TOKEN && env.QSTASH_TOKEN.trim().length > 0);
  const hasCurrentSigningKey = Boolean(
    env.QSTASH_CURRENT_SIGNING_KEY && env.QSTASH_CURRENT_SIGNING_KEY.trim().length > 0
  );
  const hasNextSigningKey = Boolean(
    env.QSTASH_NEXT_SIGNING_KEY && env.QSTASH_NEXT_SIGNING_KEY.trim().length > 0
  );

  return {
    configured: hasToken && hasCurrentSigningKey && hasNextSigningKey,
    hasToken,
    hasCurrentSigningKey,
    hasNextSigningKey,
    appUrl,
  };
}

function tryDecrypt(ciphertext: unknown): string {
  if (typeof ciphertext !== "string" || !ciphertext.trim()) return "";
  try {
    return decryptSecret(ciphertext).trim();
  } catch {
    return "";
  }
}

/**
 * Resolves QStash credentials from AES-256-GCM encrypted `admin_settings.qstash_secrets`
 * first, falling back cleanly to server environment variables when unset in DB.
 */
export async function loadQStashCredentials(
  adminOverride?: SupabaseClient | null
): Promise<ResolvedQStashCredentials> {
  const env = getServerEnv();
  const admin = adminOverride === undefined ? getSupabaseAdminClient() : adminOverride;
  let dbSecrets: Record<string, unknown> = {};

  if (admin) {
    try {
      const { data } = await admin
        .from("admin_settings")
        .select("setting_value")
        .eq("setting_key", "qstash_secrets")
        .maybeSingle();
      if (data?.setting_value && typeof data.setting_value === "object") {
        dbSecrets = data.setting_value as Record<string, unknown>;
      }
    } catch {
      // Fall back safely to env vars if DB query fails
    }
  }

  const dbToken = tryDecrypt(dbSecrets.qstash_token);
  const envToken = (env.QSTASH_TOKEN || "").trim();
  const token = dbToken || envToken;
  const tokenSource: CredentialSource = dbToken ? "superadmin" : envToken ? "env" : "none";

  const dbCurrent = tryDecrypt(dbSecrets.qstash_current_signing_key);
  const envCurrent = (env.QSTASH_CURRENT_SIGNING_KEY || "").trim();
  const currentSigningKey = dbCurrent || envCurrent;
  const currentKeySource: CredentialSource = dbCurrent
    ? "superadmin"
    : envCurrent
      ? "env"
      : "none";

  const dbNext = tryDecrypt(dbSecrets.qstash_next_signing_key);
  const envNext = (env.QSTASH_NEXT_SIGNING_KEY || "").trim();
  const nextSigningKey = dbNext || envNext;
  const nextKeySource: CredentialSource = dbNext ? "superadmin" : envNext ? "env" : "none";

  return {
    token,
    currentSigningKey,
    nextSigningKey,
    tokenSource,
    currentKeySource,
    nextKeySource,
  };
}

export async function getQStashMaskedConfigStatus(
  adminOverride?: SupabaseClient | null
): Promise<MaskedQStashCredentials> {
  const creds = await loadQStashCredentials(adminOverride);
  return {
    allConfigured: Boolean(
      creds.token && creds.currentSigningKey && creds.nextSigningKey
    ),
    tokenConfigured: Boolean(creds.token),
    tokenMasked: maskSecret(creds.token),
    tokenSource: creds.tokenSource,
    currentKeyConfigured: Boolean(creds.currentSigningKey),
    currentKeyMasked: maskSecret(creds.currentSigningKey),
    currentKeySource: creds.currentKeySource,
    nextKeyConfigured: Boolean(creds.nextSigningKey),
    nextKeyMasked: maskSecret(creds.nextSigningKey),
    nextKeySource: creds.nextKeySource,
  };
}

/**
 * Encrypts and merges non-empty QStash credentials into `admin_settings.qstash_secrets`.
 * Blank fields never overwrite existing saved credentials.
 */
export async function saveQStashCredentials(params: {
  admin: SupabaseClient;
  userId?: string | null;
  qstashToken?: string;
  qstashCurrentSigningKey?: string;
  qstashNextSigningKey?: string;
}): Promise<{ ok: boolean; updatedFields: string[]; error?: string }> {
  const { data: existingRow, error: readErr } = await params.admin
    .from("admin_settings")
    .select("setting_value")
    .eq("setting_key", "qstash_secrets")
    .maybeSingle();

  if (readErr) {
    return { ok: false, updatedFields: [], error: `Database read error: ${readErr.message}` };
  }

  const nextSecrets: Record<string, string> = {
    ...((existingRow?.setting_value as Record<string, string> | undefined) || {}),
  };
  const updatedFields: string[] = [];

  try {
    if (typeof params.qstashToken === "string" && params.qstashToken.trim().length > 0) {
      nextSecrets.qstash_token = encryptSecret(params.qstashToken.trim());
      updatedFields.push("QSTASH_TOKEN");
    }
    if (
      typeof params.qstashCurrentSigningKey === "string" &&
      params.qstashCurrentSigningKey.trim().length > 0
    ) {
      nextSecrets.qstash_current_signing_key = encryptSecret(
        params.qstashCurrentSigningKey.trim()
      );
      updatedFields.push("QSTASH_CURRENT_SIGNING_KEY");
    }
    if (
      typeof params.qstashNextSigningKey === "string" &&
      params.qstashNextSigningKey.trim().length > 0
    ) {
      nextSecrets.qstash_next_signing_key = encryptSecret(params.qstashNextSigningKey.trim());
      updatedFields.push("QSTASH_NEXT_SIGNING_KEY");
    }
  } catch (err) {
    return {
      ok: false,
      updatedFields: [],
      error:
        err instanceof Error
          ? err.message
          : "Server encryption key unavailable (APP_ENCRYPTION_KEY or SUPABASE_SERVICE_ROLE_KEY).",
    };
  }

  if (updatedFields.length === 0) {
    return {
      ok: false,
      updatedFields: [],
      error: "Provide at least one non-empty QStash credential to save or update.",
    };
  }

  const { error: upsertErr } = await params.admin.from("admin_settings").upsert(
    {
      setting_key: "qstash_secrets",
      setting_value: nextSecrets,
      is_secret: true,
      updated_by: params.userId ?? null,
    },
    { onConflict: "setting_key" }
  );

  if (upsertErr) {
    return { ok: false, updatedFields: [], error: upsertErr.message };
  }

  return { ok: true, updatedFields };
}

export async function clearQStashCredentials(admin: SupabaseClient): Promise<void> {
  await admin.from("admin_settings").delete().eq("setting_key", "qstash_secrets");
}

export function createQStashClient(tokenOverride?: string): Client {
  const token = (tokenOverride || getServerEnv().QSTASH_TOKEN || "").trim();
  if (!token) {
    throw new Error(
      "QStash credentials missing: configure QSTASH_TOKEN in Superadmin Panel or Vercel environment variables."
    );
  }
  return new Client({ token });
}

export function resolvePublicAppUrl(requestOrigin?: string | null): string {
  const configured = (getPublicEnv().NEXT_PUBLIC_APP_URL || "").trim().replace(/\/$/, "");
  if (configured && configured.startsWith("https://")) {
    return configured;
  }
  if (requestOrigin && requestOrigin.startsWith("https://")) {
    return requestOrigin.replace(/\/$/, "");
  }
  const vercelUrl = (process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL || "").trim();
  if (vercelUrl) {
    return vercelUrl.startsWith("http") ? vercelUrl.replace(/\/$/, "") : `https://${vercelUrl}`;
  }
  return configured || "http://localhost:3000";
}

/**
 * Verifies incoming QStash requests strictly using official `@upstash/qstash` `Receiver`
 * and dynamically loaded signing keys (DB Superadmin encrypted secrets -> Env fallback).
 */
export async function verifyQStashRequestSignature(params: {
  request: Request;
  rawBody: string;
  endpointPath: "/api/scheduler/trigger" | "/api/scheduler/execute";
  admin?: SupabaseClient | null;
}): Promise<{ ok: true; messageId: string | null } | { ok: false; status: number; reason: string }> {
  const creds = await loadQStashCredentials(params.admin);
  const currentSigningKey = creds.currentSigningKey;
  const nextSigningKey = creds.nextSigningKey;

  if (!currentSigningKey) {
    return {
      ok: false,
      status: 503,
      reason:
        "QSTASH_CURRENT_SIGNING_KEY is not configured. Save it in Superadmin -> Automation & Discovery or Vercel Env.",
    };
  }

  const signature =
    params.request.headers.get("upstash-signature") ||
    params.request.headers.get("Upstash-Signature") ||
    "";

  if (!signature.trim()) {
    return {
      ok: false,
      status: 401,
      reason: "Missing Upstash-Signature header.",
    };
  }

  const receiver = new Receiver({
    currentSigningKey,
    nextSigningKey: nextSigningKey || currentSigningKey,
    devMode: false,
  });

  const candidates = new Set<string>();
  const appUrl = resolvePublicAppUrl();
  candidates.add(`${appUrl}${params.endpointPath}`);

  if (params.admin) {
    try {
      const { data: cfgRow } = await params.admin
        .from("admin_settings")
        .select("setting_value")
        .eq("setting_key", "qstash_scheduler")
        .maybeSingle();
      const storedDest = (cfgRow?.setting_value as Record<string, unknown> | undefined)
        ?.destination_url;
      if (typeof storedDest === "string" && storedDest.startsWith("https://")) {
        const storedOrigin = new URL(storedDest).origin;
        candidates.add(`${storedOrigin}${params.endpointPath}`);
      }
    } catch {
      // Ignore DB lookup failure during signature check
    }
  }

  const reqProto = params.request.headers.get("x-forwarded-proto") || "https";
  const reqHost = params.request.headers.get("x-forwarded-host") || params.request.headers.get("host");
  if (reqHost) {
    candidates.add(`${reqProto}://${reqHost}${params.endpointPath}`);
  }

  const upstashRegion = params.request.headers.get("upstash-region") || undefined;

  for (const url of candidates) {
    try {
      const valid = await receiver.verify({
        signature: signature.trim(),
        body: params.rawBody,
        url,
        clockTolerance: 30,
        upstashRegion,
      });
      if (valid) {
        return {
          ok: true,
          messageId: params.request.headers.get("upstash-message-id") || null,
        };
      }
    } catch {
      // Try next canonical URL candidate
    }
  }

  return {
    ok: false,
    status: 401,
    reason: "Invalid QStash signature.",
  };
}

/**
 * Safely tests live QStash API connectivity using `client.schedules.list()` (read-only)
 * and checks signing keys without creating duplicate schedules.
 */
export async function testQStashConnection(params: {
  admin: SupabaseClient;
  override?: {
    qstashToken?: string;
    qstashCurrentSigningKey?: string;
    qstashNextSigningKey?: string;
  };
}): Promise<QStashConnectionTestResult> {
  const saved = await loadQStashCredentials(params.admin);
  const token = (params.override?.qstashToken || "").trim() || saved.token;
  const currentKey =
    (params.override?.qstashCurrentSigningKey || "").trim() || saved.currentSigningKey;
  const nextKey = (params.override?.qstashNextSigningKey || "").trim() || saved.nextSigningKey;

  const signingKeys: QStashConnectionTestResult["signingKeys"] =
    currentKey && nextKey ? "Configured" : currentKey || nextKey ? "Partial" : "Missing";
  const testedAt = new Date().toISOString();

  if (!token) {
    return {
      ok: false,
      qstashApi: "Failed",
      signingKeys,
      schedulerRegistration: "Not Registered",
      lastConnectionTest: testedAt,
      scheduleId: null,
      scheduleCount: 0,
      error: "QSTASH_TOKEN is not configured yet.",
    };
  }

  try {
    const client = createQStashClient(token);
    const schedules = await client.schedules.list();
    const matched = schedules.find(
      (s) =>
        s.scheduleId === CENTRAL_QSTASH_SCHEDULE_ID ||
        s.destination?.endsWith("/api/scheduler/trigger")
    );

    const { data: cfgRow } = await params.admin
      .from("admin_settings")
      .select("setting_value")
      .eq("setting_key", "qstash_scheduler")
      .maybeSingle();
    const prevCfg = (cfgRow?.setting_value as Record<string, unknown> | undefined) || {};

    await params.admin.from("admin_settings").upsert(
      {
        setting_key: "qstash_scheduler",
        setting_value: {
          ...prevCfg,
          last_tested_at: testedAt,
          last_test_ok: true,
          last_test_error: null,
          ...(matched ? { schedule_id: matched.scheduleId, destination_url: matched.destination } : {}),
        },
        is_secret: false,
      },
      { onConflict: "setting_key" }
    );

    return {
      ok: true,
      qstashApi: "Connected",
      signingKeys,
      schedulerRegistration: matched ? "Registered" : "Not Registered",
      lastConnectionTest: testedAt,
      scheduleId: matched?.scheduleId ?? null,
      scheduleCount: schedules.length,
      error: null,
    };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : "Failed connecting to Upstash QStash.";

    const { data: cfgRow } = await params.admin
      .from("admin_settings")
      .select("setting_value")
      .eq("setting_key", "qstash_scheduler")
      .maybeSingle();
    const prevCfg = (cfgRow?.setting_value as Record<string, unknown> | undefined) || {};

    await params.admin.from("admin_settings").upsert(
      {
        setting_key: "qstash_scheduler",
        setting_value: {
          ...prevCfg,
          last_tested_at: testedAt,
          last_test_ok: false,
          last_test_error: errorMsg,
        },
        is_secret: false,
      },
      { onConflict: "setting_key" }
    );

    return {
      ok: false,
      qstashApi: "Failed",
      signingKeys,
      schedulerRegistration: "Not Registered",
      lastConnectionTest: testedAt,
      scheduleId: null,
      scheduleCount: 0,
      error: errorMsg,
    };
  }
}

export async function registerCentralQStashSchedule(params: {
  admin: SupabaseClient;
  appUrlOverride?: string;
  cron?: string;
}): Promise<{
  ok: boolean;
  scheduleId?: string;
  destination?: string;
  cron?: string;
  error?: string;
}> {
  const creds = await loadQStashCredentials(params.admin);
  if (!creds.token) {
    return {
      ok: false,
      error: "QSTASH_TOKEN is not configured. Save your QStash credentials first.",
    };
  }

  const baseUrl = resolvePublicAppUrl(params.appUrlOverride);
  if (!baseUrl.startsWith("https://")) {
    return {
      ok: false,
      error: `QStash requires a public HTTPS destination URL (resolved: ${baseUrl}). Set NEXT_PUBLIC_APP_URL to your deployed HTTPS URL.`,
    };
  }

  const destination = `${baseUrl}/api/scheduler/trigger`;
  const cron = params.cron || CENTRAL_QSTASH_CRON;
  const client = createQStashClient(creds.token);

  try {
    const created = await client.schedules.create({
      scheduleId: CENTRAL_QSTASH_SCHEDULE_ID,
      destination,
      cron,
      method: "POST",
      retries: 2,
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ source: "qstash_central_cron" }),
    });

    const { data: cfgRow } = await params.admin
      .from("admin_settings")
      .select("setting_value")
      .eq("setting_key", "qstash_scheduler")
      .maybeSingle();
    const prevCfg = (cfgRow?.setting_value as Record<string, unknown> | undefined) || {};

    const nowIso = new Date().toISOString();
    await params.admin.from("admin_settings").upsert(
      {
        setting_key: "qstash_scheduler",
        setting_value: {
          ...prevCfg,
          schedule_id: created.scheduleId,
          destination_url: destination,
          cron,
          paused: false,
          last_registered_at: nowIso,
        },
        is_secret: false,
      },
      { onConflict: "setting_key" }
    );

    return {
      ok: true,
      scheduleId: created.scheduleId,
      destination,
      cron,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to register QStash schedule.",
    };
  }
}

export async function setCentralSchedulePausedState(params: {
  admin: SupabaseClient;
  paused: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  const creds = await loadQStashCredentials(params.admin);
  const { data: row } = await params.admin
    .from("admin_settings")
    .select("setting_value")
    .eq("setting_key", "qstash_scheduler")
    .maybeSingle();

  const currentVal = (row?.setting_value as Record<string, unknown> | undefined) || {};
  const scheduleId =
    (typeof currentVal.schedule_id === "string" && currentVal.schedule_id) ||
    CENTRAL_QSTASH_SCHEDULE_ID;

  if (creds.token) {
    try {
      const client = createQStashClient(creds.token);
      if (params.paused) {
        await client.schedules.pause({ schedule: scheduleId });
      } else {
        await client.schedules.resume({ schedule: scheduleId });
      }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "QStash schedule pause/resume failed.",
      };
    }
  }

  await params.admin.from("admin_settings").upsert(
    {
      setting_key: "qstash_scheduler",
      setting_value: {
        ...currentVal,
        schedule_id: scheduleId,
        paused: params.paused,
      },
      is_secret: false,
    },
    { onConflict: "setting_key" }
  );

  return { ok: true };
}

export async function enqueueUserExecutionViaQStash(params: {
  admin?: SupabaseClient | null;
  runId: string;
  userId: string;
  executionDate: string;
  appUrlOverride?: string;
}): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  const creds = await loadQStashCredentials(params.admin);
  if (!creds.token) {
    return {
      ok: false,
      error: "QSTASH_TOKEN is not configured in Superadmin Panel or environment variables.",
    };
  }

  const baseUrl = resolvePublicAppUrl(params.appUrlOverride);
  const destination = `${baseUrl}/api/scheduler/execute`;
  const client = createQStashClient(creds.token);

  try {
    const res = await client.publishJSON({
      url: destination,
      body: {
        executionId: params.runId,
        userId: params.userId,
        executionDate: params.executionDate,
      },
      retries: 3,
      deduplicationId: `benzwell-exec-${params.runId}`,
    });
    return {
      ok: true,
      messageId: res.messageId,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed publishing execution task to QStash.",
    };
  }
}

export async function getQStashLiveStatus(admin: SupabaseClient): Promise<{
  envConfigured: boolean;
  hasToken: boolean;
  hasSigningKeys: boolean;
  credentials: MaskedQStashCredentials;
  qstashConnected: boolean;
  scheduleRegistered: boolean;
  scheduleId: string | null;
  destinationUrl: string | null;
  cron: string;
  isPaused: boolean;
  nextScheduleTime: string | null;
  lastScheduleTime: string | null;
  lastRegisteredAt: string | null;
  lastTestedAt: string | null;
  lastTestOk: boolean | null;
  lastTestError: string | null;
  qstashError: string | null;
}> {
  const [creds, maskedCreds, cfgRes] = await Promise.all([
    loadQStashCredentials(admin),
    getQStashMaskedConfigStatus(admin),
    admin.from("admin_settings").select("setting_value").eq("setting_key", "qstash_scheduler").maybeSingle(),
  ]);

  const dbCfg = (cfgRes.data?.setting_value as Record<string, unknown> | undefined) || {};
  const storedId =
    (typeof dbCfg.schedule_id === "string" && dbCfg.schedule_id) ||
    CENTRAL_QSTASH_SCHEDULE_ID;

  let qstashConnected = false;
  let scheduleRegistered = false;
  let isPaused = Boolean(dbCfg.paused);
  let nextScheduleTime: string | null = null;
  let lastScheduleTime: string | null = null;
  let destinationUrl =
    typeof dbCfg.destination_url === "string" ? dbCfg.destination_url : null;
  let cron =
    typeof dbCfg.cron === "string" && dbCfg.cron ? dbCfg.cron : CENTRAL_QSTASH_CRON;
  let qstashError: string | null = null;

  if (creds.token) {
    try {
      const client = createQStashClient(creds.token);
      const schedules = await client.schedules.list();
      qstashConnected = true;
      const found = schedules.find(
        (s) => s.scheduleId === storedId || s.destination?.endsWith("/api/scheduler/trigger")
      );
      if (found) {
        scheduleRegistered = true;
        isPaused = Boolean(found.isPaused);
        destinationUrl = found.destination || destinationUrl;
        cron = found.cron || cron;
        nextScheduleTime = found.nextScheduleTime
          ? new Date(found.nextScheduleTime).toISOString()
          : null;
        lastScheduleTime = found.lastScheduleTime
          ? new Date(found.lastScheduleTime).toISOString()
          : null;
      }
    } catch (err) {
      qstashError = err instanceof Error ? err.message : "Unable to reach Upstash QStash API.";
    }
  }

  return {
    envConfigured: maskedCreds.allConfigured,
    hasToken: maskedCreds.tokenConfigured,
    hasSigningKeys: maskedCreds.currentKeyConfigured && maskedCreds.nextKeyConfigured,
    credentials: maskedCreds,
    qstashConnected,
    scheduleRegistered,
    scheduleId: scheduleRegistered
      ? maskSecret(storedId) || storedId
      : typeof dbCfg.schedule_id === "string"
        ? maskSecret(dbCfg.schedule_id) || dbCfg.schedule_id
        : null,
    destinationUrl,
    cron,
    isPaused,
    nextScheduleTime,
    lastScheduleTime,
    lastRegisteredAt:
      typeof dbCfg.last_registered_at === "string" ? dbCfg.last_registered_at : null,
    lastTestedAt: typeof dbCfg.last_tested_at === "string" ? dbCfg.last_tested_at : null,
    lastTestOk: typeof dbCfg.last_test_ok === "boolean" ? dbCfg.last_test_ok : null,
    lastTestError: typeof dbCfg.last_test_error === "string" ? dbCfg.last_test_error : null,
    qstashError,
  };
}
