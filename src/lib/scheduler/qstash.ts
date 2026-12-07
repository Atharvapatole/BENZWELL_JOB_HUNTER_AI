import { Client, Receiver } from "@upstash/qstash";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getPublicEnv, getServerEnv } from "@/lib/env";

export const CENTRAL_QSTASH_SCHEDULE_ID = "benzwell-central-daily-trigger";
export const CENTRAL_QSTASH_CRON = "* * * * *";

export interface QStashEnvStatus {
  configured: boolean;
  hasToken: boolean;
  hasCurrentSigningKey: boolean;
  hasNextSigningKey: boolean;
  appUrl: string;
}

export function getQStashEnvStatus(appUrlOverride?: string): QStashEnvStatus {
  const env = getServerEnv();
  const appUrl = (appUrlOverride || getPublicEnv().NEXT_PUBLIC_APP_URL || "http://localhost:3000")
    .trim()
    .replace(/\/$/, "");

  const hasToken = Boolean(env.QSTASH_TOKEN && env.QSTASH_TOKEN.trim().length > 10);
  const hasCurrentSigningKey = Boolean(
    env.QSTASH_CURRENT_SIGNING_KEY && env.QSTASH_CURRENT_SIGNING_KEY.trim().length > 10
  );
  const hasNextSigningKey = Boolean(
    env.QSTASH_NEXT_SIGNING_KEY && env.QSTASH_NEXT_SIGNING_KEY.trim().length > 10
  );

  return {
    configured: hasToken && hasCurrentSigningKey && hasNextSigningKey,
    hasToken,
    hasCurrentSigningKey,
    hasNextSigningKey,
    appUrl,
  };
}

export function createQStashClient(): Client {
  const env = getServerEnv();
  if (!env.QSTASH_TOKEN || !env.QSTASH_TOKEN.trim()) {
    throw new Error("QSTASH_TOKEN environment variable is not configured.");
  }
  return new Client({ token: env.QSTASH_TOKEN.trim() });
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
 * Verifies incoming QStash requests strictly using official `@upstash/qstash` `Receiver`.
 * Never falls back to unauthenticated execution when signing keys are missing or invalid.
 */
export async function verifyQStashRequestSignature(params: {
  request: Request;
  rawBody: string;
  endpointPath: "/api/scheduler/trigger" | "/api/scheduler/execute";
  admin?: SupabaseClient | null;
}): Promise<{ ok: true; messageId: string | null } | { ok: false; status: number; reason: string }> {
  const env = getServerEnv();
  const currentSigningKey = (env.QSTASH_CURRENT_SIGNING_KEY || "").trim();
  const nextSigningKey = (env.QSTASH_NEXT_SIGNING_KEY || "").trim();

  if (!currentSigningKey) {
    return {
      ok: false,
      status: 503,
      reason: "QSTASH_CURRENT_SIGNING_KEY is not configured on server.",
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

  // Build canonical URL candidates from configured public app origin + stored schedule destination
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
      // Try next canonical URL candidate; only cryptographic verification succeeds
    }
  }

  return {
    ok: false,
    status: 401,
    reason: "Invalid QStash signature.",
  };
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
  const envStatus = getQStashEnvStatus(params.appUrlOverride);
  if (!envStatus.hasToken) {
    return { ok: false, error: "QSTASH_TOKEN is not configured." };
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
  const client = createQStashClient();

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

    const nowIso = new Date().toISOString();
    await params.admin.from("admin_settings").upsert(
      {
        setting_key: "qstash_scheduler",
        setting_value: {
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
  const { data: row } = await params.admin
    .from("admin_settings")
    .select("setting_value")
    .eq("setting_key", "qstash_scheduler")
    .maybeSingle();

  const currentVal = (row?.setting_value as Record<string, unknown> | undefined) || {};
  const scheduleId =
    (typeof currentVal.schedule_id === "string" && currentVal.schedule_id) ||
    CENTRAL_QSTASH_SCHEDULE_ID;

  if (getQStashEnvStatus().hasToken) {
    try {
      const client = createQStashClient();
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
  runId: string;
  userId: string;
  executionDate: string;
  appUrlOverride?: string;
}): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  const envStatus = getQStashEnvStatus(params.appUrlOverride);
  if (!envStatus.hasToken) {
    return { ok: false, error: "QSTASH_TOKEN not configured." };
  }

  const baseUrl = resolvePublicAppUrl(params.appUrlOverride);
  const destination = `${baseUrl}/api/scheduler/execute`;
  const client = createQStashClient();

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
  qstashConnected: boolean;
  scheduleRegistered: boolean;
  scheduleId: string | null;
  destinationUrl: string | null;
  cron: string;
  isPaused: boolean;
  nextScheduleTime: string | null;
  lastScheduleTime: string | null;
  lastRegisteredAt: string | null;
  qstashError: string | null;
}> {
  const envStatus = getQStashEnvStatus();
  const { data: cfgRow } = await admin
    .from("admin_settings")
    .select("setting_value")
    .eq("setting_key", "qstash_scheduler")
    .maybeSingle();

  const dbCfg = (cfgRow?.setting_value as Record<string, unknown> | undefined) || {};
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

  if (envStatus.hasToken) {
    try {
      const client = createQStashClient();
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
    envConfigured: envStatus.configured,
    hasToken: envStatus.hasToken,
    hasSigningKeys: envStatus.hasCurrentSigningKey && envStatus.hasNextSigningKey,
    qstashConnected,
    scheduleRegistered,
    scheduleId: scheduleRegistered ? storedId : typeof dbCfg.schedule_id === "string" ? dbCfg.schedule_id : null,
    destinationUrl,
    cron,
    isPaused,
    nextScheduleTime,
    lastScheduleTime,
    lastRegisteredAt:
      typeof dbCfg.last_registered_at === "string" ? dbCfg.last_registered_at : null,
    qstashError,
  };
}
