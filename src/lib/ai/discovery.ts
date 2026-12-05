import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { sanitizeErrorMessage } from "@/lib/utils";
import type { AiProviderName } from "@/types/database";
import type { AiPricingType, DiscoveredAiModel } from "./types";

interface OpenRouterRawModel {
  id: string;
  name?: string;
  description?: string;
  context_length?: number;
  architecture?: {
    input_modalities?: string[];
    output_modalities?: string[];
    modality?: string;
  };
  pricing?: {
    prompt?: string;
    completion?: string;
    request?: string;
    image?: string;
  };
  supported_parameters?: string[];
}

interface GroqRawModel {
  id: string;
  owned_by?: string;
  active?: boolean;
  context_window?: number;
  created?: number;
}

interface GeminiRawModel {
  name: string;
  baseModelId?: string;
  displayName?: string;
  description?: string;
  inputTokenLimit?: number;
  outputTokenLimit?: number;
  supportedGenerationMethods?: string[];
}

export interface DiscoveryProviderResult {
  provider: AiProviderName;
  ok: boolean;
  models: DiscoveredAiModel[];
  availableCount: number;
  freeCount: number;
  error?: string;
  discoveredAt: string;
}

// In-memory fallback cache when DB table 004 hasn't been migrated yet
const memoryModelCache = new Map<AiProviderName, { fetchedAt: number; models: DiscoveredAiModel[] }>();

export function getMemoryCachedModels(provider?: AiProviderName): DiscoveredAiModel[] {
  if (provider) {
    return memoryModelCache.get(provider)?.models ?? [];
  }
  return Array.from(memoryModelCache.values()).flatMap((v) => v.models);
}

export function classifyOpenRouterPricing(pricing?: OpenRouterRawModel["pricing"]): {
  pricingType: AiPricingType;
  promptPrice: number;
  completionPrice: number;
} {
  if (!pricing) {
    return { pricingType: "paid", promptPrice: 1, completionPrice: 1 };
  }
  const prompt = Number(pricing.prompt ?? "NaN");
  const completion = Number(pricing.completion ?? "NaN");
  const request = Number(pricing.request ?? "0");
  const image = Number(pricing.image ?? "0");

  if (Number.isNaN(prompt) || Number.isNaN(completion)) {
    return { pricingType: "paid", promptPrice: 1, completionPrice: 1 };
  }
  if (prompt < 0 || completion < 0) {
    return { pricingType: "dynamic", promptPrice: prompt, completionPrice: completion };
  }
  if (
    prompt === 0 &&
    completion === 0 &&
    (Number.isNaN(request) || request === 0) &&
    (Number.isNaN(image) || image === 0)
  ) {
    return { pricingType: "free", promptPrice: 0, completionPrice: 0 };
  }
  return { pricingType: "paid", promptPrice: prompt, completionPrice: completion };
}

export function parseOpenRouterModelsPayload(rawList: OpenRouterRawModel[]): DiscoveredAiModel[] {
  const now = new Date().toISOString();
  const parsed: DiscoveredAiModel[] = [];

  for (const m of rawList) {
    if (!m.id) continue;
    const { pricingType, promptPrice, completionPrice } = classifyOpenRouterPricing(m.pricing);
    const inputMods = m.architecture?.input_modalities || [];
    const outputMods = m.architecture?.output_modalities || [];
    const modality = (m.architecture?.modality || "").toLowerCase();
    const params = m.supported_parameters || [];

    const supportsText =
      outputMods.includes("text") ||
      modality.endsWith("->text") ||
      modality.includes("text->") ||
      (outputMods.length === 0 && !modality.includes("->image"));

    const supportsVision =
      inputMods.includes("image") || modality.includes("image");
    const supportsJson =
      params.includes("response_format") || params.includes("structured_outputs");
    const supportsTools =
      params.includes("tools") || params.includes("tool_choice");

    parsed.push({
      provider: "openrouter",
      model_id: m.id,
      model_name: m.name || m.id,
      pricing_type: pricingType,
      prompt_price: promptPrice,
      completion_price: completionPrice,
      context_length: Number(m.context_length) || 4096,
      supports_text: supportsText,
      supports_json: supportsJson,
      supports_tools: supportsTools,
      supports_vision: supportsVision,
      enabled: true,
      availability_status: "available",
      cooldown_until: null,
      success_count: 0,
      failure_count: 0,
      consecutive_failures: 0,
      avg_latency_ms: 0,
      last_http_status: 200,
      last_error: null,
      last_checked_at: now,
      last_success_at: null,
      metadata: {
        modality: m.architecture?.modality || null,
        supported_parameters: params,
      },
    });
  }

  return parsed;
}

export async function fetchOpenRouterModels(apiKey?: string): Promise<DiscoveryProviderResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  const now = new Date().toISOString();

  try {
    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const res = await fetch("https://openrouter.ai/api/v1/models", {
      method: "GET",
      signal: controller.signal,
      headers,
    });

    if (!res.ok) {
      const errText = await res.text();
      return {
        provider: "openrouter",
        ok: false,
        models: [],
        availableCount: 0,
        freeCount: 0,
        error: `OpenRouter models API HTTP ${res.status}: ${errText.slice(0, 180)}`,
        discoveredAt: now,
      };
    }

    const json = (await res.json()) as { data?: OpenRouterRawModel[] };
    const models = parseOpenRouterModelsPayload(json.data || []);
    const freeCount = models.filter((m) => m.pricing_type === "free" && m.supports_text).length;

    memoryModelCache.set("openrouter", { fetchedAt: Date.now(), models });
    return {
      provider: "openrouter",
      ok: true,
      models,
      availableCount: models.length,
      freeCount,
      discoveredAt: now,
    };
  } catch (err) {
    return {
      provider: "openrouter",
      ok: false,
      models: [],
      availableCount: 0,
      freeCount: 0,
      error: sanitizeErrorMessage(err),
      discoveredAt: now,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function parseGroqModelsPayload(rawList: GroqRawModel[]): DiscoveredAiModel[] {
  const now = new Date().toISOString();
  const parsed: DiscoveredAiModel[] = [];

  for (const m of rawList) {
    if (!m.id) continue;
    const idLower = m.id.toLowerCase();
    const isActive = m.active !== false;
    const isNonTextChat =
      idLower.includes("whisper") ||
      idLower.includes("tts") ||
      idLower.includes("orpheus") ||
      idLower.includes("guard") ||
      idLower.includes("safeguard");

    parsed.push({
      provider: "groq",
      model_id: m.id,
      model_name: m.id,
      pricing_type: "free_tier",
      prompt_price: 0,
      completion_price: 0,
      context_length: Number(m.context_window) || 8192,
      supports_text: !isNonTextChat,
      supports_json: !isNonTextChat,
      supports_tools: !isNonTextChat && !idLower.includes("gemma"),
      supports_vision: idLower.includes("vision") || idLower.includes("scout") || idLower.includes("maverick"),
      enabled: !isNonTextChat,
      availability_status: isActive ? "available" : "unavailable",
      cooldown_until: null,
      success_count: 0,
      failure_count: 0,
      consecutive_failures: 0,
      avg_latency_ms: 0,
      last_http_status: isActive ? 200 : 404,
      last_error: null,
      last_checked_at: now,
      last_success_at: null,
      metadata: {
        owned_by: m.owned_by || null,
        active: isActive,
      },
    });
  }

  return parsed;
}

export async function fetchGroqModels(apiKey: string): Promise<DiscoveryProviderResult> {
  const now = new Date().toISOString();
  if (!apiKey) {
    return {
      provider: "groq",
      ok: false,
      models: [],
      availableCount: 0,
      freeCount: 0,
      error: "GROQ_API_KEY is not configured.",
      discoveredAt: now,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    const res = await fetch("https://api.groq.com/openai/v1/models", {
      method: "GET",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
    });

    if (!res.ok) {
      const errText = await res.text();
      return {
        provider: "groq",
        ok: false,
        models: [],
        availableCount: 0,
        freeCount: 0,
        error: `Groq models API HTTP ${res.status}: ${errText.slice(0, 180)}`,
        discoveredAt: now,
      };
    }

    const json = (await res.json()) as { data?: GroqRawModel[] };
    const models = parseGroqModelsPayload(json.data || []);
    const availText = models.filter((m) => m.availability_status === "available" && m.supports_text);

    memoryModelCache.set("groq", { fetchedAt: Date.now(), models });
    return {
      provider: "groq",
      ok: true,
      models,
      availableCount: availText.length,
      freeCount: availText.length,
      discoveredAt: now,
    };
  } catch (err) {
    return {
      provider: "groq",
      ok: false,
      models: [],
      availableCount: 0,
      freeCount: 0,
      error: sanitizeErrorMessage(err),
      discoveredAt: now,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function parseGeminiModelsPayload(rawList: GeminiRawModel[]): DiscoveredAiModel[] {
  const now = new Date().toISOString();
  const parsed: DiscoveredAiModel[] = [];

  for (const m of rawList) {
    const modelId = (m.name || m.baseModelId || "").replace(/^models\//, "");
    if (!modelId) continue;
    const idLower = modelId.toLowerCase();
    const methods = m.supportedGenerationMethods || [];
    const supportsGenerateContent = methods.includes("generateContent");
    const isSpecializedNonChat =
      idLower.includes("embedding") ||
      idLower.includes("imagen") ||
      idLower.includes("veo") ||
      idLower.includes("aqa") ||
      idLower.includes("tts") ||
      idLower.includes("native-audio") ||
      idLower.includes("robotics");

    const supportsText = supportsGenerateContent && !isSpecializedNonChat;

    parsed.push({
      provider: "gemini",
      model_id: modelId,
      model_name: m.displayName || modelId,
      pricing_type: "free_tier",
      prompt_price: 0,
      completion_price: 0,
      context_length: Number(m.inputTokenLimit) || 32768,
      supports_text: supportsText,
      supports_json: supportsText,
      supports_tools: supportsText && !idLower.includes("gemma"),
      supports_vision: supportsText && idLower.includes("gemini"),
      enabled: supportsText,
      availability_status: supportsText ? "available" : "unavailable",
      cooldown_until: null,
      success_count: 0,
      failure_count: 0,
      consecutive_failures: 0,
      avg_latency_ms: 0,
      last_http_status: 200,
      last_error: null,
      last_checked_at: now,
      last_success_at: null,
      metadata: {
        supportedGenerationMethods: methods,
        outputTokenLimit: m.outputTokenLimit || null,
      },
    });
  }

  return parsed;
}

export async function fetchGeminiModels(apiKey: string): Promise<DiscoveryProviderResult> {
  const now = new Date().toISOString();
  if (!apiKey) {
    return {
      provider: "gemini",
      ok: false,
      models: [],
      availableCount: 0,
      freeCount: 0,
      error: "GEMINI_API_KEY is not configured.",
      discoveredAt: now,
    };
  }

  const allRaw: GeminiRawModel[] = [];
  let pageToken = "";

  for (let page = 0; page < 4; page++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const qs = new URLSearchParams({ key: apiKey, pageSize: "100" });
      if (pageToken) qs.set("pageToken", pageToken);

      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?${qs.toString()}`,
        { signal: controller.signal }
      );
      if (!res.ok) {
        const errText = await res.text();
        return {
          provider: "gemini",
          ok: false,
          models: [],
          availableCount: 0,
          freeCount: 0,
          error: `Gemini models API HTTP ${res.status}: ${errText.slice(0, 180)}`,
          discoveredAt: now,
        };
      }

      const json = (await res.json()) as {
        models?: GeminiRawModel[];
        nextPageToken?: string;
      };
      allRaw.push(...(json.models || []));
      if (!json.nextPageToken) break;
      pageToken = json.nextPageToken;
    } catch (err) {
      return {
        provider: "gemini",
        ok: false,
        models: [],
        availableCount: 0,
        freeCount: 0,
        error: sanitizeErrorMessage(err),
        discoveredAt: now,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  const models = parseGeminiModelsPayload(allRaw);
  const availText = models.filter((m) => m.availability_status === "available" && m.supports_text);
  memoryModelCache.set("gemini", { fetchedAt: Date.now(), models });

  return {
    provider: "gemini",
    ok: true,
    models,
    availableCount: availText.length,
    freeCount: availText.length,
    discoveredAt: now,
  };
}

export async function syncProviderCatalogToDb(result: DiscoveryProviderResult): Promise<void> {
  const admin = getSupabaseAdminClient();
  if (!admin) return;

  try {
    if (!result.ok) {
      await admin
        .from("provider_health")
        .update({
          status: result.error?.includes("not configured") ? "unconfigured" : "degraded",
          last_checked_at: result.discoveredAt,
          last_error: result.error?.slice(0, 300) ?? null,
        })
        .eq("provider", result.provider);
      return;
    }

    // Fetch existing enabled/health stats so we preserve admin toggles & counters
    const { data: existingRows } = await admin
      .from("ai_models")
      .select("model_id, enabled, success_count, failure_count, avg_latency_ms, last_success_at")
      .eq("provider", result.provider);

    const existingMap = new Map((existingRows || []).map((r) => [r.model_id, r]));
    const discoveredIds = new Set(result.models.map((m) => m.model_id));

    // Upsert in chunks of 100
    for (let i = 0; i < result.models.length; i += 100) {
      const batch = result.models.slice(i, i + 100).map((m) => {
        const prev = existingMap.get(m.model_id);
        return {
          provider: m.provider,
          model_id: m.model_id,
          model_name: m.model_name,
          pricing_type: m.pricing_type,
          prompt_price: m.prompt_price,
          completion_price: m.completion_price,
          context_length: m.context_length,
          supports_text: m.supports_text,
          supports_json: m.supports_json,
          supports_tools: m.supports_tools,
          supports_vision: m.supports_vision,
          enabled: prev ? prev.enabled : m.enabled,
          availability_status: m.availability_status,
          cooldown_until: null,
          success_count: prev ? prev.success_count : 0,
          failure_count: prev ? prev.failure_count : 0,
          consecutive_failures: 0,
          avg_latency_ms: prev ? prev.avg_latency_ms : 0,
          last_checked_at: result.discoveredAt,
          last_success_at: prev ? prev.last_success_at : null,
          metadata: m.metadata || {},
        };
      });

      await admin
        .from("ai_models")
        .upsert(batch, { onConflict: "provider,model_id" });
    }

    // Mark models removed from provider catalog as unavailable
    const staleIds = Array.from(existingMap.keys()).filter((id) => !discoveredIds.has(id));
    if (staleIds.length > 0) {
      await admin
        .from("ai_models")
        .update({
          availability_status: "unavailable",
          last_checked_at: result.discoveredAt,
          last_error: "Removed from live provider catalog",
        })
        .eq("provider", result.provider)
        .in("model_id", staleIds);
    }

    // Update provider_health summary & default_model if missing/unavailable
    const { data: ph } = await admin
      .from("provider_health")
      .select("default_model")
      .eq("provider", result.provider)
      .maybeSingle();

    const eligibleLive = result.models.filter(
      (m) =>
        m.supports_text &&
        m.availability_status === "available" &&
        (m.pricing_type === "free" || m.pricing_type === "free_tier")
    );

    const currentDefaultValid = eligibleLive.some((m) => m.model_id === ph?.default_model);
    const chosenDefault = currentDefaultValid
      ? ph?.default_model
      : eligibleLive[0]?.model_id || ph?.default_model || "";

    await admin
      .from("provider_health")
      .update({
        status: eligibleLive.length > 0 ? "healthy" : "degraded",
        last_checked_at: result.discoveredAt,
        last_discovery_at: result.discoveredAt,
        available_models_count: result.availableCount,
        free_models_count: result.freeCount,
        failed_models_count: staleIds.length,
        default_model: chosenDefault,
        last_error: null,
      })
      .eq("provider", result.provider);
  } catch {
    // Graceful no-op if migration 004 hasn't been executed yet
  }
}
