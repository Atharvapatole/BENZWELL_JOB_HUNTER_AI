import crypto from "crypto";
import { z } from "zod";
import { decryptSecret } from "@/lib/crypto";
import { getServerEnv } from "@/lib/env";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { sanitizeErrorMessage } from "@/lib/utils";
import type { AiProviderName } from "@/types/database";
import {
  fetchGeminiModels,
  fetchGroqModels,
  fetchOpenRouterModels,
  getMemoryCachedModels,
  syncProviderCatalogToDb,
  type DiscoveryProviderResult,
} from "./discovery";
import { selectEligibleModelsForTask, type ProviderRuntimeConfig } from "./selector";
import {
  DEFAULT_AI_ROUTING_CONFIG,
  DEFAULT_TASK_PREFERENCES,
  mapOperationToTaskKey,
  type AiModelAvailability,
  type AiRoutingConfig,
  type AiTaskKey,
  type AiTaskPreference,
  type DiscoveredAiModel,
} from "./types";

export interface AiCallOptions {
  userId?: string | null;
  operation: string;
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  cacheTtlMs?: number;
  preferredProvider?: AiProviderName;
}

export interface AiCallResult<T = string> {
  ok: boolean;
  data?: T;
  provider?: AiProviderName;
  model?: string;
  latencyMs?: number;
  cached?: boolean;
  setupRequired?: boolean;
  freeModeBlocked?: boolean;
  attemptedModels?: string[];
  queuedTaskId?: string | null;
  error?: string;
}

export class ProviderHttpError extends Error {
  status: number;
  provider: AiProviderName;
  modelId: string;

  constructor(provider: AiProviderName, modelId: string, status: number, message: string) {
    super(message);
    this.provider = provider;
    this.modelId = modelId;
    this.status = status;
  }
}

export type ModelExecutorFn = (
  cfg: ProviderRuntimeConfig,
  model: DiscoveredAiModel,
  opts: AiCallOptions
) => Promise<{ text: string; inputTokens: number; outputTokens: number }>;

const responseCache = new Map<
  string,
  { expiresAt: number; value: string; provider: AiProviderName; model: string }
>();

function getEnvApiKey(provider: AiProviderName): string {
  const env = getServerEnv();
  if (provider === "groq") return env.GROQ_API_KEY || "";
  if (provider === "gemini") return env.GEMINI_API_KEY || "";
  return env.OPENROUTER_API_KEY || "";
}

export async function loadProviderConfigs(): Promise<ProviderRuntimeConfig[]> {
  const defaults: Record<AiProviderName, ProviderRuntimeConfig> = {
    openrouter: {
      provider: "openrouter",
      apiKey: getEnvApiKey("openrouter"),
      defaultModel: "",
      enabled: true,
      priority: 1,
      dailyLimit: 500,
    },
    groq: {
      provider: "groq",
      apiKey: getEnvApiKey("groq"),
      defaultModel: "",
      enabled: true,
      priority: 2,
      dailyLimit: 1000,
    },
    gemini: {
      provider: "gemini",
      apiKey: getEnvApiKey("gemini"),
      defaultModel: "",
      enabled: true,
      priority: 3,
      dailyLimit: 1000,
    },
  };

  const admin = getSupabaseAdminClient();
  if (!admin) {
    return Object.values(defaults).sort((a, b) => a.priority - b.priority);
  }

  try {
    const [{ data: healthRows }, { data: secretRow }] = await Promise.all([
      admin.from("provider_health").select("*"),
      admin
        .from("admin_settings")
        .select("setting_value")
        .eq("setting_key", "ai_provider_keys")
        .maybeSingle(),
    ]);

    if (healthRows) {
      for (const row of healthRows) {
        const p = row.provider as AiProviderName;
        if (defaults[p]) {
          defaults[p].enabled = Boolean(row.enabled);
          defaults[p].priority = Number(row.priority) || defaults[p].priority;
          defaults[p].defaultModel = row.default_model || "";
          defaults[p].dailyLimit = Number(row.daily_request_limit) || defaults[p].dailyLimit;
        }
      }
    }

    const encryptedKeys =
      (secretRow?.setting_value as Record<string, string> | undefined) ?? {};
    for (const p of ["openrouter", "groq", "gemini"] as AiProviderName[]) {
      if (encryptedKeys[p]) {
        try {
          const decrypted = decryptSecret(encryptedKeys[p]);
          if (decrypted) defaults[p].apiKey = decrypted;
        } catch {
          // Keep env key if decryption fails
        }
      }
    }
  } catch {
    // Fallback to env defaults
  }

  return Object.values(defaults).sort((a, b) => a.priority - b.priority);
}

export async function loadRoutingConfig(): Promise<AiRoutingConfig> {
  const admin = getSupabaseAdminClient();
  if (!admin) return DEFAULT_AI_ROUTING_CONFIG;
  try {
    const { data } = await admin
      .from("admin_settings")
      .select("setting_value")
      .eq("setting_key", "ai_routing_config")
      .maybeSingle();
    const val = (data?.setting_value as Partial<AiRoutingConfig> | undefined) || {};
    return {
      free_mode: val.free_mode ?? true,
      cooldown_minutes: Number(val.cooldown_minutes) || 15,
      auto_refresh_hours: Number(val.auto_refresh_hours) || 6,
      max_consecutive_failures: Number(val.max_consecutive_failures) || 3,
    };
  } catch {
    return DEFAULT_AI_ROUTING_CONFIG;
  }
}

export async function loadTaskPreference(taskKey: AiTaskKey): Promise<AiTaskPreference> {
  const fallback = DEFAULT_TASK_PREFERENCES[taskKey] || DEFAULT_TASK_PREFERENCES.general;
  const admin = getSupabaseAdminClient();
  if (!admin) return fallback;
  try {
    const { data } = await admin
      .from("ai_task_preferences")
      .select("*")
      .eq("task_key", taskKey)
      .maybeSingle();
    if (!data) return fallback;
    return {
      task_key: taskKey,
      display_name: data.display_name || fallback.display_name,
      selection_strategy: data.selection_strategy || fallback.selection_strategy,
      preferred_provider: (data.preferred_provider as AiProviderName | null) ?? null,
      preferred_model_id: data.preferred_model_id ?? null,
      require_json: Boolean(data.require_json),
      require_tools: Boolean(data.require_tools),
      require_vision: Boolean(data.require_vision),
      min_context_length: Number(data.min_context_length) || fallback.min_context_length,
    };
  } catch {
    return fallback;
  }
}

export async function refreshProviderCatalog(
  provider: AiProviderName,
  configs?: ProviderRuntimeConfig[]
): Promise<DiscoveryProviderResult> {
  const all = configs ?? (await loadProviderConfigs());
  const cfg = all.find((c) => c.provider === provider);
  const apiKey = cfg?.apiKey || "";

  let res: DiscoveryProviderResult;
  if (provider === "openrouter") {
    res = await fetchOpenRouterModels(apiKey);
  } else if (provider === "groq") {
    res = await fetchGroqModels(apiKey);
  } else {
    res = await fetchGeminiModels(apiKey);
  }

  await syncProviderCatalogToDb(res);
  return res;
}

export async function refreshAllProviderCatalogs(
  configs?: ProviderRuntimeConfig[]
): Promise<DiscoveryProviderResult[]> {
  const all = configs ?? (await loadProviderConfigs());
  const targets = all.filter((c) => Boolean(c.apiKey) || c.provider === "openrouter");
  return Promise.all(targets.map((c) => refreshProviderCatalog(c.provider, all)));
}

async function loadModelCatalog(
  configs: ProviderRuntimeConfig[],
  autoRefreshHours: number,
  preferredProvider?: AiProviderName
): Promise<DiscoveredAiModel[]> {
  const admin = getSupabaseAdminClient();
  let models: DiscoveredAiModel[] = [];

  if (admin) {
    try {
      const { data } = await admin.from("ai_models").select("*");
      if (data && data.length > 0) {
        models = data as DiscoveredAiModel[];
      }
    } catch {
      // Migration 004 may not have run yet; fallback to memory cache
    }
  }

  if (models.length === 0) {
    models = getMemoryCachedModels();
  }

  // Check if any configured provider is missing models or has a stale discovery timestamp
  const staleCutoff = Date.now() - autoRefreshHours * 60 * 60 * 1000;
  const providersToRefresh = configs.filter((c) => {
    if (!c.enabled || !c.apiKey) return false;
    if (preferredProvider && c.provider !== preferredProvider && models.some((m) => m.provider === preferredProvider)) {
      return false;
    }
    const provModels = models.filter((m) => m.provider === c.provider);
    if (provModels.length === 0) return true;
    const latestCheck = provModels.reduce((max, m) => {
      const t = m.last_checked_at ? new Date(m.last_checked_at).getTime() : 0;
      return Math.max(max, t);
    }, 0);
    return latestCheck < staleCutoff;
  });

  if (providersToRefresh.length > 0) {
    const refreshed = await Promise.all(
      providersToRefresh.map((c) => refreshProviderCatalog(c.provider, configs))
    );
    // Reload from DB or merge memory cache
    if (admin) {
      try {
        const { data } = await admin.from("ai_models").select("*");
        if (data && data.length > 0) {
          return data as DiscoveredAiModel[];
        }
      } catch {
        // ignore
      }
    }
    for (const r of refreshed) {
      if (r.ok) {
        models = [...models.filter((m) => m.provider !== r.provider), ...r.models];
      }
    }
  }

  return models;
}

export const defaultModelExecutor: ModelExecutorFn = async (cfg, model, opts) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);

  try {
    if (cfg.provider === "groq") {
      const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify({
          model: model.model_id,
          temperature: opts.temperature ?? 0.2,
          max_tokens: opts.maxTokens ?? 2048,
          ...(opts.jsonMode && model.supports_json
            ? { response_format: { type: "json_object" } }
            : {}),
          messages: [
            { role: "system", content: opts.systemPrompt },
            { role: "user", content: opts.userPrompt },
          ],
        }),
      });
      if (!res.ok) {
        const body = await res.text();
        throw new ProviderHttpError("groq", model.model_id, res.status, `Groq HTTP ${res.status}: ${body.slice(0, 220)}`);
      }
      const data = await res.json();
      const text = data.choices?.[0]?.message?.content;
      if (!text) {
        throw new ProviderHttpError("groq", model.model_id, 502, "Groq returned empty completion");
      }
      return {
        text,
        inputTokens: data.usage?.prompt_tokens ?? 0,
        outputTokens: data.usage?.completion_tokens ?? 0,
      };
    }

    if (cfg.provider === "openrouter") {
      const env = getServerEnv();
      const sendOpenRouter = async (useResponseFormat: boolean) =>
        fetch("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          signal: controller.signal,
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${cfg.apiKey}`,
            "HTTP-Referer": env.NEXT_PUBLIC_APP_URL || "https://benzwell.ai",
            "X-Title": "BENZWELL AI",
          },
          body: JSON.stringify({
            model: model.model_id,
            temperature: opts.temperature ?? 0.2,
            max_tokens: opts.maxTokens ?? 2048,
            ...(useResponseFormat ? { response_format: { type: "json_object" } } : {}),
            messages: [
              { role: "system", content: opts.systemPrompt },
              { role: "user", content: opts.userPrompt },
            ],
          }),
        });

      const useJsonFmt = Boolean(opts.jsonMode && model.supports_json);
      let res = await sendOpenRouter(useJsonFmt);
      // Some OpenRouter free endpoints reject response_format with 400; retry without it cleanly
      if (!res.ok && res.status === 400 && useJsonFmt) {
        res = await sendOpenRouter(false);
      }

      if (!res.ok) {
        const body = await res.text();
        throw new ProviderHttpError(
          "openrouter",
          model.model_id,
          res.status,
          `OpenRouter HTTP ${res.status}: ${body.slice(0, 220)}`
        );
      }
      const data = await res.json();
      const text = data.choices?.[0]?.message?.content;
      if (!text) {
        throw new ProviderHttpError(
          "openrouter",
          model.model_id,
          502,
          "OpenRouter returned empty completion"
        );
      }
      return {
        text,
        inputTokens: data.usage?.prompt_tokens ?? 0,
        outputTokens: data.usage?.completion_tokens ?? 0,
      };
    }

    // Gemini native REST API
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model.model_id
    )}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;

    const res = await fetch(endpoint, {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: opts.systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: opts.userPrompt }] }],
        generationConfig: {
          temperature: opts.temperature ?? 0.2,
          maxOutputTokens: opts.maxTokens ?? 2048,
          ...(opts.jsonMode && model.supports_json ? { responseMimeType: "application/json" } : {}),
        },
      }),
    });

    if (!res.ok) {
      const body = await res.text();
      throw new ProviderHttpError(
        "gemini",
        model.model_id,
        res.status,
        `Gemini HTTP ${res.status}: ${body.slice(0, 220)}`
      );
    }

    const data = await res.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) {
      throw new ProviderHttpError("gemini", model.model_id, 502, "Gemini returned empty completion");
    }
    return {
      text,
      inputTokens: data.usageMetadata?.promptTokenCount ?? 0,
      outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
    };
  } finally {
    clearTimeout(timeout);
  }
};

export function classifyModelFailure(
  status: number | undefined,
  message: string,
  prevConsecutiveFailures: number,
  routingConfig: AiRoutingConfig
): {
  nextAvailability: AiModelAvailability;
  cooldownUntil: string | null;
  skipProviderForRequest: boolean;
} {
  const lower = message.toLowerCase();

  if (status === 401 || status === 403) {
    return {
      nextAvailability: "unavailable",
      cooldownUntil: new Date(Date.now() + routingConfig.cooldown_minutes * 60 * 1000).toISOString(),
      skipProviderForRequest: true,
    };
  }

  if (
    status === 404 ||
    lower.includes("unavailable for free") ||
    lower.includes("does not exist") ||
    lower.includes("model not found")
  ) {
    return {
      nextAvailability: "unavailable",
      cooldownUntil: null,
      skipProviderForRequest: false,
    };
  }

  if (status === 429 || lower.includes("rate limit")) {
    return {
      nextAvailability: "rate_limited",
      cooldownUntil: new Date(Date.now() + routingConfig.cooldown_minutes * 60 * 1000).toISOString(),
      skipProviderForRequest: false,
    };
  }

  const nextConsec = prevConsecutiveFailures + 1;
  if (nextConsec >= routingConfig.max_consecutive_failures) {
    return {
      nextAvailability: "cooldown",
      cooldownUntil: new Date(Date.now() + routingConfig.cooldown_minutes * 60 * 1000).toISOString(),
      skipProviderForRequest: false,
    };
  }

  return {
    nextAvailability: "available",
    cooldownUntil: null,
    skipProviderForRequest: false,
  };
}

async function recordModelTelemetry(params: {
  userId?: string | null;
  model: DiscoveredAiModel;
  operation: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  success: boolean;
  httpStatus: number;
  fallbackAttempt: number;
  nextAvailability?: AiModelAvailability;
  cooldownUntil?: string | null;
  errorMessage?: string;
}) {
  const admin = getSupabaseAdminClient();
  if (!admin) return;
  const nowIso = new Date().toISOString();

  try {
    await admin.from("ai_usage").insert({
      user_id: params.userId ?? null,
      provider: params.model.provider,
      model: params.model.model_id,
      operation: params.operation,
      input_tokens: params.inputTokens,
      output_tokens: params.outputTokens,
      latency_ms: params.latencyMs,
      cached: false,
      success: params.success,
      http_status: params.httpStatus,
      fallback_attempt: params.fallbackAttempt,
      error_message: params.errorMessage
        ? sanitizeErrorMessage(new Error(params.errorMessage))
        : null,
    });

    const prevTotal = params.model.success_count + params.model.failure_count;
    const newAvgLatency =
      prevTotal === 0
        ? params.latencyMs
        : Math.round((params.model.avg_latency_ms * prevTotal + params.latencyMs) / (prevTotal + 1));

    await admin
      .from("ai_models")
      .update({
        availability_status: params.success ? "available" : params.nextAvailability ?? "available",
        cooldown_until: params.success ? null : params.cooldownUntil ?? null,
        success_count: params.success ? params.model.success_count + 1 : params.model.success_count,
        failure_count: params.success ? params.model.failure_count : params.model.failure_count + 1,
        consecutive_failures: params.success ? 0 : params.model.consecutive_failures + 1,
        avg_latency_ms: newAvgLatency,
        last_http_status: params.httpStatus,
        last_error: params.success
          ? null
          : sanitizeErrorMessage(new Error(params.errorMessage || "Request failed")).slice(0, 300),
        last_checked_at: nowIso,
        ...(params.success ? { last_success_at: nowIso } : {}),
      })
      .eq("provider", params.model.provider)
      .eq("model_id", params.model.model_id);

    await admin
      .from("provider_health")
      .update({
        status: params.success ? "healthy" : "degraded",
        last_checked_at: nowIso,
        avg_latency_ms: params.latencyMs,
        last_error: params.success
          ? null
          : sanitizeErrorMessage(new Error(params.errorMessage || "Request failed")).slice(0, 300),
      })
      .eq("provider", params.model.provider);
  } catch {
    // Non-blocking telemetry
  }
}

async function queueRetryableTask(opts: AiCallOptions, reason: string): Promise<string | null> {
  const admin = getSupabaseAdminClient();
  if (!admin) return null;
  try {
    const { data } = await admin
      .from("ai_tasks")
      .insert({
        user_id: opts.userId ?? null,
        task_type: `ai:${opts.operation}`,
        status: "retrying",
        input_data: {
          operation: opts.operation,
          userPromptPreview: opts.userPrompt.slice(0, 400),
        },
        error_message: reason,
        scheduled_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
      })
      .select("id")
      .single();
    return data?.id ?? null;
  } catch {
    return null;
  }
}

export async function routeWithFallback(params: {
  opts: AiCallOptions;
  configs: ProviderRuntimeConfig[];
  models: DiscoveredAiModel[];
  taskPref: AiTaskPreference;
  routingConfig: AiRoutingConfig;
  executor?: ModelExecutorFn;
  persistTelemetry?: boolean;
}): Promise<AiCallResult<string>> {
  const { opts, configs, models, taskPref, routingConfig } = params;
  const executor = params.executor ?? defaultModelExecutor;
  const persistTelemetry = params.persistTelemetry ?? true;

  const configuredProviders = configs.filter((c) => c.enabled && Boolean(c.apiKey));
  if (configuredProviders.length === 0) {
    return {
      ok: false,
      setupRequired: true,
      error:
        "No AI providers are configured yet. Add OPENROUTER_API_KEY, GROQ_API_KEY, or GEMINI_API_KEY in .env.local or Superadmin Settings.",
    };
  }

  const candidates = selectEligibleModelsForTask({
    models,
    providerConfigs: configs,
    taskPref,
    routingConfig,
    preferredProvider: opts.preferredProvider,
    requireJson: opts.jsonMode,
  });

  if (candidates.length === 0) {
    return {
      ok: false,
      freeModeBlocked: routingConfig.free_mode,
      error: routingConfig.free_mode
        ? "FREE MODE is enabled, and no eligible free models are currently available across configured providers. Refresh model catalogues or wait for rate-limit cooldowns."
        : "No eligible AI models are currently available across configured providers.",
    };
  }

  const cfgMap = new Map(configuredProviders.map((c) => [c.provider, c]));
  const disabledProvidersForReq = new Set<AiProviderName>();
  const errors: string[] = [];
  const attemptedModels: string[] = [];
  const maxAttempts = Math.min(candidates.length, 10);

  for (let i = 0; i < maxAttempts; i++) {
    const model = candidates[i];
    if (disabledProvidersForReq.has(model.provider)) continue;

    const cfg = cfgMap.get(model.provider);
    if (!cfg) continue;

    const label = `${model.provider}:${model.model_id}`;
    attemptedModels.push(label);
    const start = Date.now();

    try {
      const res = await executor(cfg, model, opts);
      const latencyMs = Date.now() - start;

      if (persistTelemetry) {
        await recordModelTelemetry({
          userId: opts.userId,
          model,
          operation: opts.operation,
          inputTokens: res.inputTokens,
          outputTokens: res.outputTokens,
          latencyMs,
          success: true,
          httpStatus: 200,
          fallbackAttempt: i,
        });
      }

      return {
        ok: true,
        data: res.text,
        provider: model.provider,
        model: model.model_id,
        latencyMs,
        cached: false,
        attemptedModels,
      };
    } catch (err) {
      const latencyMs = Date.now() - start;
      const status = err instanceof ProviderHttpError ? err.status : 500;
      const msg = sanitizeErrorMessage(err);
      errors.push(`${label} -> ${msg}`);

      const classified = classifyModelFailure(
        status,
        msg,
        model.consecutive_failures,
        routingConfig
      );

      if (classified.skipProviderForRequest) {
        disabledProvidersForReq.add(model.provider);
      }

      if (persistTelemetry) {
        await recordModelTelemetry({
          userId: opts.userId,
          model,
          operation: opts.operation,
          inputTokens: 0,
          outputTokens: 0,
          latencyMs,
          success: false,
          httpStatus: status,
          fallbackAttempt: i,
          nextAvailability: classified.nextAvailability,
          cooldownUntil: classified.cooldownUntil,
          errorMessage: msg,
        });
      }

      // Brief backoff only on transient 5xx/429 before next fallback candidate
      if (status === 429 || status >= 500) {
        await new Promise((r) => setTimeout(r, Math.min(250 * (i + 1), 800)));
      }
    }
  }

  const combinedError = `All eligible AI models failed (${attemptedModels.length} tried): ${errors.join(" | ")}`;
  const queuedTaskId = persistTelemetry ? await queueRetryableTask(opts, combinedError) : null;

  return {
    ok: false,
    attemptedModels,
    queuedTaskId,
    error: combinedError,
  };
}

export async function callAiText(opts: AiCallOptions): Promise<AiCallResult<string>> {
  const cacheKey = crypto
    .createHash("sha256")
    .update(`${opts.operation}|${opts.systemPrompt}|${opts.userPrompt}|${Boolean(opts.jsonMode)}`)
    .digest("hex");

  if (opts.cacheTtlMs && opts.cacheTtlMs > 0) {
    const hit = responseCache.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) {
      return {
        ok: true,
        data: hit.value,
        provider: hit.provider,
        model: hit.model,
        latencyMs: 0,
        cached: true,
      };
    }
  }

  const taskKey = mapOperationToTaskKey(opts.operation);
  const [configs, routingConfig, taskPref] = await Promise.all([
    loadProviderConfigs(),
    loadRoutingConfig(),
    loadTaskPreference(taskKey),
  ]);

  const models = await loadModelCatalog(
    configs,
    routingConfig.auto_refresh_hours,
    opts.preferredProvider
  );

  const result = await routeWithFallback({
    opts,
    configs,
    models,
    taskPref,
    routingConfig,
  });

  if (result.ok && result.data && opts.cacheTtlMs && opts.cacheTtlMs > 0) {
    responseCache.set(cacheKey, {
      expiresAt: Date.now() + opts.cacheTtlMs,
      value: result.data,
      provider: result.provider!,
      model: result.model!,
    });
  }

  return result;
}

export function extractJsonFromAiResponse(raw: string): unknown {
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    }
    throw new Error("AI response did not contain valid JSON.");
  }
}

export async function callAiJson<T>(
  opts: AiCallOptions,
  schema: z.ZodType<T>
): Promise<AiCallResult<T>> {
  const res = await callAiText({ ...opts, jsonMode: true });
  if (!res.ok || !res.data) {
    return {
      ok: false,
      setupRequired: res.setupRequired,
      freeModeBlocked: res.freeModeBlocked,
      attemptedModels: res.attemptedModels,
      queuedTaskId: res.queuedTaskId,
      error: res.error,
    };
  }

  try {
    const parsedJson = extractJsonFromAiResponse(res.data);
    const validated = schema.safeParse(parsedJson);
    if (!validated.success) {
      return {
        ok: false,
        provider: res.provider,
        model: res.model,
        attemptedModels: res.attemptedModels,
        error: `AI JSON schema validation failed: ${validated.error.issues[0]?.message}`,
      };
    }
    return {
      ok: true,
      data: validated.data,
      provider: res.provider,
      model: res.model,
      latencyMs: res.latencyMs,
      cached: res.cached,
      attemptedModels: res.attemptedModels,
    };
  } catch (err) {
    return {
      ok: false,
      provider: res.provider,
      model: res.model,
      attemptedModels: res.attemptedModels,
      error: err instanceof Error ? err.message : "Failed to parse AI JSON response",
    };
  }
}
