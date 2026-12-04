import crypto from "crypto";
import { z } from "zod";
import { decryptSecret } from "@/lib/crypto";
import { getServerEnv } from "@/lib/env";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { sanitizeErrorMessage } from "@/lib/utils";
import type { AiProviderName } from "@/types/database";

export interface AiProviderConfig {
  provider: AiProviderName;
  apiKey: string;
  model: string;
  enabled: boolean;
  priority: number;
  dailyLimit: number;
}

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
  queuedTaskId?: string | null;
  error?: string;
}

const responseCache = new Map<string, { expiresAt: number; value: string; provider: AiProviderName; model: string }>();

function getEnvApiKey(provider: AiProviderName): string {
  const env = getServerEnv();
  if (provider === "groq") return env.GROQ_API_KEY || "";
  if (provider === "gemini") return env.GEMINI_API_KEY || "";
  return env.OPENROUTER_API_KEY || "";
}

function getEnvDefaultModel(provider: AiProviderName): string {
  const env = getServerEnv();
  if (provider === "groq") return env.GROQ_DEFAULT_MODEL;
  if (provider === "gemini") return env.GEMINI_DEFAULT_MODEL;
  return env.OPENROUTER_DEFAULT_MODEL;
}

export async function loadProviderConfigs(): Promise<AiProviderConfig[]> {
  const defaults: Record<AiProviderName, AiProviderConfig> = {
    groq: {
      provider: "groq",
      apiKey: getEnvApiKey("groq"),
      model: getEnvDefaultModel("groq"),
      enabled: true,
      priority: 1,
      dailyLimit: 1000,
    },
    gemini: {
      provider: "gemini",
      apiKey: getEnvApiKey("gemini"),
      model: getEnvDefaultModel("gemini"),
      enabled: true,
      priority: 2,
      dailyLimit: 1000,
    },
    openrouter: {
      provider: "openrouter",
      apiKey: getEnvApiKey("openrouter"),
      model: getEnvDefaultModel("openrouter"),
      enabled: true,
      priority: 3,
      dailyLimit: 500,
    },
  };

  const admin = getSupabaseAdminClient();
  if (!admin) {
    return Object.values(defaults).sort((a, b) => a.priority - b.priority);
  }

  try {
    const [{ data: healthRows }, { data: secretRow }] = await Promise.all([
      admin.from("provider_health").select("*"),
      admin.from("admin_settings").select("setting_value").eq("setting_key", "ai_provider_keys").maybeSingle(),
    ]);

    if (healthRows) {
      for (const row of healthRows) {
        const p = row.provider as AiProviderName;
        if (defaults[p]) {
          defaults[p].enabled = Boolean(row.enabled);
          defaults[p].priority = Number(row.priority) || defaults[p].priority;
          defaults[p].model = row.default_model || defaults[p].model;
          defaults[p].dailyLimit = Number(row.daily_request_limit) || defaults[p].dailyLimit;
        }
      }
    }

    const encryptedKeys = (secretRow?.setting_value as Record<string, string> | undefined) ?? {};
    for (const p of ["groq", "gemini", "openrouter"] as AiProviderName[]) {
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

async function executeProviderRequest(
  cfg: AiProviderConfig,
  opts: AiCallOptions
): Promise<{ text: string; inputTokens: number; outputTokens: number }> {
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
          model: cfg.model,
          temperature: opts.temperature ?? 0.2,
          max_tokens: opts.maxTokens ?? 2048,
          ...(opts.jsonMode ? { response_format: { type: "json_object" } } : {}),
          messages: [
            { role: "system", content: opts.systemPrompt },
            { role: "user", content: opts.userPrompt },
          ],
        }),
      });
      if (!res.ok) {
        const body = await res.text();
        throw new Error(`Groq HTTP ${res.status}: ${body.slice(0, 200)}`);
      }
      const data = await res.json();
      const text = data.choices?.[0]?.message?.content;
      if (!text) throw new Error("Groq returned empty completion");
      return {
        text,
        inputTokens: data.usage?.prompt_tokens ?? 0,
        outputTokens: data.usage?.completion_tokens ?? 0,
      };
    }

    if (cfg.provider === "openrouter") {
      const env = getServerEnv();
      const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.apiKey}`,
          "HTTP-Referer": env.NEXT_PUBLIC_APP_URL || "https://benzwell.ai",
          "X-Title": "BENZWELL AI",
        },
        body: JSON.stringify({
          model: cfg.model,
          temperature: opts.temperature ?? 0.2,
          max_tokens: opts.maxTokens ?? 2048,
          ...(opts.jsonMode ? { response_format: { type: "json_object" } } : {}),
          messages: [
            { role: "system", content: opts.systemPrompt },
            { role: "user", content: opts.userPrompt },
          ],
        }),
      });
      if (!res.ok) {
        const body = await res.text();
        throw new Error(`OpenRouter HTTP ${res.status}: ${body.slice(0, 200)}`);
      }
      const data = await res.json();
      const text = data.choices?.[0]?.message?.content;
      if (!text) throw new Error("OpenRouter returned empty completion");
      return {
        text,
        inputTokens: data.usage?.prompt_tokens ?? 0,
        outputTokens: data.usage?.completion_tokens ?? 0,
      };
    }

    // Gemini native REST API
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      cfg.model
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
          ...(opts.jsonMode ? { responseMimeType: "application/json" } : {}),
        },
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Gemini HTTP ${res.status}: ${body.slice(0, 200)}`);
    }
    const data = await res.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error("Gemini returned empty completion");
    return {
      text,
      inputTokens: data.usageMetadata?.promptTokenCount ?? 0,
      outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function recordUsageAndHealth(params: {
  userId?: string | null;
  provider: AiProviderName;
  model: string;
  operation: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  cached: boolean;
  success: boolean;
  errorMessage?: string;
}) {
  const admin = getSupabaseAdminClient();
  if (!admin) return;
  try {
    await admin.from("ai_usage").insert({
      user_id: params.userId ?? null,
      provider: params.provider,
      model: params.model,
      operation: params.operation,
      input_tokens: params.inputTokens,
      output_tokens: params.outputTokens,
      latency_ms: params.latencyMs,
      cached: params.cached,
      success: params.success,
      error_message: params.errorMessage ? sanitizeErrorMessage(new Error(params.errorMessage)) : null,
    });

    await admin
      .from("provider_health")
      .update({
        status: params.success ? "healthy" : "degraded",
        last_checked_at: new Date().toISOString(),
        avg_latency_ms: params.latencyMs,
        last_error: params.success ? null : (params.errorMessage || "Request failed").slice(0, 300),
      })
      .eq("provider", params.provider);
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

  let configs = await loadProviderConfigs();
  if (opts.preferredProvider) {
    configs = [
      ...configs.filter((c) => c.provider === opts.preferredProvider),
      ...configs.filter((c) => c.provider !== opts.preferredProvider),
    ];
  }

  const configured = configs.filter((c) => c.enabled && Boolean(c.apiKey));
  if (configured.length === 0) {
    return {
      ok: false,
      setupRequired: true,
      error:
        "No AI providers are configured yet. Add GROQ_API_KEY, GEMINI_API_KEY, or OPENROUTER_API_KEY in .env.local or Superadmin Settings.",
    };
  }

  const errors: string[] = [];

  for (const cfg of configured) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const start = Date.now();
      try {
        const res = await executeProviderRequest(cfg, opts);
        const latencyMs = Date.now() - start;

        await recordUsageAndHealth({
          userId: opts.userId,
          provider: cfg.provider,
          model: cfg.model,
          operation: opts.operation,
          inputTokens: res.inputTokens,
          outputTokens: res.outputTokens,
          latencyMs,
          cached: false,
          success: true,
        });

        if (opts.cacheTtlMs && opts.cacheTtlMs > 0) {
          responseCache.set(cacheKey, {
            expiresAt: Date.now() + opts.cacheTtlMs,
            value: res.text,
            provider: cfg.provider,
            model: cfg.model,
          });
        }

        return {
          ok: true,
          data: res.text,
          provider: cfg.provider,
          model: cfg.model,
          latencyMs,
          cached: false,
        };
      } catch (err) {
        const latencyMs = Date.now() - start;
        const msg = sanitizeErrorMessage(err);
        errors.push(`${cfg.provider} (attempt ${attempt + 1}): ${msg}`);
        await recordUsageAndHealth({
          userId: opts.userId,
          provider: cfg.provider,
          model: cfg.model,
          operation: opts.operation,
          inputTokens: 0,
          outputTokens: 0,
          latencyMs,
          cached: false,
          success: false,
          errorMessage: msg,
        });
        // Exponential backoff before retry
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 450));
        }
      }
    }
  }

  const combinedError = `All AI providers failed: ${errors.join(" | ")}`;
  const queuedTaskId = await queueRetryableTask(opts, combinedError);

  return {
    ok: false,
    queuedTaskId,
    error: combinedError,
  };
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
    };
  } catch (err) {
    return {
      ok: false,
      provider: res.provider,
      model: res.model,
      error: err instanceof Error ? err.message : "Failed to parse AI JSON response",
    };
  }
}
