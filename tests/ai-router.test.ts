import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  classifyOpenRouterPricing,
  fetchOpenRouterModels,
  parseGeminiModelsPayload,
  parseGroqModelsPayload,
  parseOpenRouterModelsPayload,
} from "@/lib/ai/discovery";
import {
  classifyModelFailure,
  ProviderHttpError,
  routeWithFallback,
} from "@/lib/ai/router";
import { isModelFreeEligible, selectEligibleModelsForTask } from "@/lib/ai/selector";
import {
  DEFAULT_AI_ROUTING_CONFIG,
  DEFAULT_TASK_PREFERENCES,
  type DiscoveredAiModel,
} from "@/lib/ai/types";
import type { ProviderRuntimeConfig } from "@/lib/ai/selector";

function makeConfigs(): ProviderRuntimeConfig[] {
  return [
    { provider: "openrouter", apiKey: "or-key", defaultModel: "", enabled: true, priority: 1, dailyLimit: 500 },
    { provider: "groq", apiKey: "groq-key", defaultModel: "", enabled: true, priority: 2, dailyLimit: 1000 },
    { provider: "gemini", apiKey: "gem-key", defaultModel: "", enabled: true, priority: 3, dailyLimit: 1000 },
  ];
}

function makeModel(overrides: Partial<DiscoveredAiModel>): DiscoveredAiModel {
  return {
    provider: "openrouter",
    model_id: "test/model:free",
    model_name: "Test Model Free",
    pricing_type: "free",
    prompt_price: 0,
    completion_price: 0,
    context_length: 32768,
    supports_text: true,
    supports_json: true,
    supports_tools: false,
    supports_vision: false,
    enabled: true,
    availability_status: "available",
    cooldown_until: null,
    success_count: 0,
    failure_count: 0,
    consecutive_failures: 0,
    avg_latency_ms: 0,
    last_http_status: 200,
    last_error: null,
    last_checked_at: new Date().toISOString(),
    last_success_at: null,
    ...overrides,
  };
}

describe("Dynamic Model Discovery Parsers (OpenRouter, Groq, Gemini)", () => {
  it("classifies OpenRouter pricing strictly into free, dynamic (-1), and paid", () => {
    expect(classifyOpenRouterPricing({ prompt: "0", completion: "0", request: "0", image: "0" }).pricingType).toBe("free");
    expect(classifyOpenRouterPricing({ prompt: "-1", completion: "-1" }).pricingType).toBe("dynamic");
    expect(classifyOpenRouterPricing({ prompt: "0.000001", completion: "0.000002" }).pricingType).toBe("paid");
    expect(classifyOpenRouterPricing(undefined).pricingType).toBe("paid");
  });

  it("extracts OpenRouter capabilities (text, vision, json, tools) from metadata", () => {
    const parsed = parseOpenRouterModelsPayload([
      {
        id: "google/gemma-3-27b-it:free",
        name: "Gemma 3 27B (free)",
        context_length: 96000,
        architecture: {
          input_modalities: ["text", "image"],
          output_modalities: ["text"],
          modality: "text+image->text",
        },
        pricing: { prompt: "0", completion: "0" },
        supported_parameters: ["temperature", "response_format", "tools"],
      },
      {
        id: "openrouter/auto",
        name: "Auto Router",
        context_length: 128000,
        pricing: { prompt: "-1", completion: "-1" },
      },
    ]);

    expect(parsed).toHaveLength(2);
    expect(parsed[0].pricing_type).toBe("free");
    expect(parsed[0].supports_text).toBe(true);
    expect(parsed[0].supports_vision).toBe(true);
    expect(parsed[0].supports_json).toBe(true);
    expect(parsed[0].supports_tools).toBe(true);
    expect(parsed[1].pricing_type).toBe("dynamic");
  });

  it("filters Groq inactive and non-text utility models (whisper/tts/guard)", () => {
    const parsed = parseGroqModelsPayload([
      { id: "llama-3.1-8b-instant", active: true, context_window: 131072 },
      { id: "whisper-large-v3", active: true, context_window: 448 },
      { id: "deprecated-model", active: false, context_window: 8192 },
    ]);

    expect(parsed.find((m) => m.model_id === "llama-3.1-8b-instant")?.supports_text).toBe(true);
    expect(parsed.find((m) => m.model_id === "whisper-large-v3")?.supports_text).toBe(false);
    expect(parsed.find((m) => m.model_id === "deprecated-model")?.availability_status).toBe("unavailable");
  });

  it("filters Gemini models by supportedGenerationMethods and non-chat types", () => {
    const parsed = parseGeminiModelsPayload([
      {
        name: "models/gemini-2.5-flash",
        displayName: "Gemini 2.5 Flash",
        inputTokenLimit: 1048576,
        supportedGenerationMethods: ["generateContent"],
      },
      {
        name: "models/text-embedding-004",
        displayName: "Text Embedding",
        inputTokenLimit: 2048,
        supportedGenerationMethods: ["embedContent"],
      },
    ]);

    expect(parsed[0].model_id).toBe("gemini-2.5-flash");
    expect(parsed[0].supports_text).toBe(true);
    expect(parsed[1].supports_text).toBe(false);
  });

  it("fetches live OpenRouter public model catalogue and finds real free models", async () => {
    const res = await fetchOpenRouterModels();
    // In CI/offline sandboxes fetch may fail; if reachable, validate actual free models exist
    if (res.ok) {
      expect(res.models.length).toBeGreaterThan(25);
      expect(res.freeCount).toBeGreaterThan(0);
      const freeModels = res.models.filter((m) => m.pricing_type === "free" && m.supports_text);
      expect(freeModels.every((m) => m.prompt_price === 0 && m.completion_price === 0)).toBe(true);
    } else {
      expect(res.error).toBeTruthy();
    }
  });
});

describe("FREE MODE & Task-Based Model Selection", () => {
  it("never selects paid or dynamic models when FREE MODE is enabled", () => {
    const models: DiscoveredAiModel[] = [
      makeModel({ model_id: "openai/gpt-4o", pricing_type: "paid", prompt_price: 0.000005, completion_price: 0.000015 }),
      makeModel({ model_id: "openrouter/auto", pricing_type: "dynamic", prompt_price: -1, completion_price: -1 }),
      makeModel({ model_id: "qwen/qwen3:free", pricing_type: "free", prompt_price: 0, completion_price: 0 }),
    ];

    const selected = selectEligibleModelsForTask({
      models,
      providerConfigs: makeConfigs(),
      taskPref: { ...DEFAULT_TASK_PREFERENCES.resume_parsing, preferred_model_id: "openai/gpt-4o" },
      routingConfig: { ...DEFAULT_AI_ROUTING_CONFIG, free_mode: true },
      requireJson: true,
    });

    expect(selected).toHaveLength(1);
    expect(selected[0].model_id).toBe("qwen/qwen3:free");
    expect(isModelFreeEligible(selected[0])).toBe(true);
  });

  it("blocks execution cleanly if only paid models exist while FREE MODE is enabled", async () => {
    const paidOnly = [
      makeModel({ model_id: "anthropic/claude-sonnet", pricing_type: "paid", prompt_price: 0.000003, completion_price: 0.000015 }),
    ];

    const res = await routeWithFallback({
      opts: { operation: "resume_extraction", systemPrompt: "sys", userPrompt: "usr", jsonMode: true },
      configs: makeConfigs(),
      models: paidOnly,
      taskPref: DEFAULT_TASK_PREFERENCES.resume_parsing,
      routingConfig: { ...DEFAULT_AI_ROUTING_CONFIG, free_mode: true },
      persistTelemetry: false,
      executor: async () => {
        throw new Error("Should never execute paid model in FREE MODE");
      },
    });

    expect(res.ok).toBe(false);
    expect(res.freeModeBlocked).toBe(true);
  });

  it("skips models in active cooldown and restores them once cooldown expires", () => {
    const now = Date.now();
    const cooledModel = makeModel({
      model_id: "cooled-model:free",
      availability_status: "rate_limited",
      cooldown_until: new Date(now + 60_000).toISOString(),
    });
    const healthyModel = makeModel({ model_id: "healthy-model:free" });

    const duringCooldown = selectEligibleModelsForTask({
      models: [cooledModel, healthyModel],
      providerConfigs: makeConfigs(),
      taskPref: DEFAULT_TASK_PREFERENCES.general,
      routingConfig: DEFAULT_AI_ROUTING_CONFIG,
      nowMs: now,
    });
    expect(duringCooldown.map((m) => m.model_id)).toEqual(["healthy-model:free"]);

    const afterCooldown = selectEligibleModelsForTask({
      models: [cooledModel, healthyModel],
      providerConfigs: makeConfigs(),
      taskPref: DEFAULT_TASK_PREFERENCES.general,
      routingConfig: DEFAULT_AI_ROUTING_CONFIG,
      nowMs: now + 120_000,
    });
    expect(afterCooldown).toHaveLength(2);
  });
});

describe("Multi-Model Automatic Fallback Router (Simulated Failures)", () => {
  it("falls back automatically across OpenRouter free models -> Groq -> Gemini on 404/429/500", async () => {
    const models: DiscoveredAiModel[] = [
      makeModel({ provider: "openrouter", model_id: "or-dead:free" }),
      makeModel({ provider: "openrouter", model_id: "or-ratelimited:free" }),
      makeModel({ provider: "groq", model_id: "groq-500", pricing_type: "free_tier" }),
      makeModel({ provider: "gemini", model_id: "gemini-working", pricing_type: "free_tier" }),
    ];

    const visited: string[] = [];
    const res = await routeWithFallback({
      opts: { operation: "cover_letter", systemPrompt: "sys", userPrompt: "usr" },
      configs: makeConfigs(),
      models,
      taskPref: DEFAULT_TASK_PREFERENCES.cover_letter,
      routingConfig: DEFAULT_AI_ROUTING_CONFIG,
      persistTelemetry: false,
      executor: async (_cfg, model) => {
        visited.push(`${model.provider}:${model.model_id}`);
        if (model.model_id === "or-dead:free") {
          throw new ProviderHttpError("openrouter", model.model_id, 404, "unavailable for free");
        }
        if (model.model_id === "or-ratelimited:free") {
          throw new ProviderHttpError("openrouter", model.model_id, 429, "rate limit exceeded");
        }
        if (model.model_id === "groq-500") {
          throw new ProviderHttpError("groq", model.model_id, 503, "service unavailable");
        }
        return { text: "Tailored cover letter", inputTokens: 10, outputTokens: 20 };
      },
    });

    expect(res.ok).toBe(true);
    expect(res.provider).toBe("gemini");
    expect(res.model).toBe("gemini-working");
    expect(visited).toHaveLength(4);
    // No duplicate retries of dead 404 models in same request
    expect(new Set(visited).size).toBe(4);
  });

  it("skips remaining models on a provider after HTTP 401/403 auth error", async () => {
    const models: DiscoveredAiModel[] = [
      makeModel({ provider: "openrouter", model_id: "or-1:free" }),
      makeModel({ provider: "openrouter", model_id: "or-2:free" }),
      makeModel({ provider: "groq", model_id: "groq-ok", pricing_type: "free_tier" }),
    ];

    const visited: string[] = [];
    const res = await routeWithFallback({
      opts: { operation: "job_matching", systemPrompt: "sys", userPrompt: "usr" },
      configs: makeConfigs(),
      models,
      taskPref: DEFAULT_TASK_PREFERENCES.job_matching,
      routingConfig: DEFAULT_AI_ROUTING_CONFIG,
      persistTelemetry: false,
      executor: async (_cfg, model) => {
        visited.push(`${model.provider}:${model.model_id}`);
        if (model.provider === "openrouter") {
          throw new ProviderHttpError("openrouter", model.model_id, 401, "Invalid API key");
        }
        return { text: "OK", inputTokens: 5, outputTokens: 5 };
      },
    });

    expect(res.ok).toBe(true);
    expect(res.provider).toBe("groq");
    // OpenRouter second model skipped after 401 on first model
    expect(visited.filter((v) => v.startsWith("openrouter:"))).toHaveLength(1);
  });

  it("returns explicit failure when every eligible model fails", async () => {
    const models = [
      makeModel({ provider: "openrouter", model_id: "m1:free" }),
      makeModel({ provider: "groq", model_id: "m2", pricing_type: "free_tier" }),
    ];

    const res = await routeWithFallback({
      opts: { operation: "resume_parsing", systemPrompt: "sys", userPrompt: "usr" },
      configs: makeConfigs(),
      models,
      taskPref: DEFAULT_TASK_PREFERENCES.resume_parsing,
      routingConfig: DEFAULT_AI_ROUTING_CONFIG,
      persistTelemetry: false,
      executor: async (_cfg, model) => {
        throw new ProviderHttpError(model.provider, model.model_id, 500, "Provider down");
      },
    });

    expect(res.ok).toBe(false);
    expect(res.attemptedModels).toHaveLength(2);
    expect(res.error).toContain("All eligible AI models failed");
  });

  it("classifies 404, 429, 401, and repeated 5xx errors into proper availability states", () => {
    expect(classifyModelFailure(404, "unavailable for free", 0, DEFAULT_AI_ROUTING_CONFIG).nextAvailability).toBe("unavailable");
    expect(classifyModelFailure(429, "rate limit", 0, DEFAULT_AI_ROUTING_CONFIG).nextAvailability).toBe("rate_limited");
    expect(classifyModelFailure(401, "unauthorized", 0, DEFAULT_AI_ROUTING_CONFIG).skipProviderForRequest).toBe(true);
    expect(classifyModelFailure(500, "err", 2, DEFAULT_AI_ROUTING_CONFIG).nextAvailability).toBe("cooldown");
  });

  it("validates 004_ai_model_discovery.sql migration contents", () => {
    const sql = fs.readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/004_ai_model_discovery.sql"),
      "utf8"
    );
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.ai_models");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.ai_task_preferences");
    expect(sql).toContain('"free_mode": true');
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
  });
});
