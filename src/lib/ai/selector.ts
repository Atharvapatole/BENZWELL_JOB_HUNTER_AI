import type { AiProviderName } from "@/types/database";
import type {
  AiRoutingConfig,
  AiTaskPreference,
  DiscoveredAiModel,
} from "./types";

export interface ProviderRuntimeConfig {
  provider: AiProviderName;
  apiKey: string;
  defaultModel: string;
  enabled: boolean;
  priority: number;
  dailyLimit: number;
}

export function isModelFreeEligible(model: Pick<DiscoveredAiModel, "provider" | "pricing_type" | "prompt_price" | "completion_price">): boolean {
  if (model.provider === "openrouter") {
    return (
      model.pricing_type === "free" &&
      model.prompt_price === 0 &&
      model.completion_price === 0
    );
  }
  return model.pricing_type === "free" || model.pricing_type === "free_tier";
}

function scoreModelForTask(
  model: DiscoveredAiModel,
  providerCfg: ProviderRuntimeConfig,
  taskPref: AiTaskPreference,
  requireJson: boolean,
  preferredProvider?: AiProviderName
): number {
  let score = 0;

  // 1. Provider priority & explicit override
  if (preferredProvider && model.provider === preferredProvider) {
    score += 200;
  } else {
    score += Math.max(0, 90 - providerCfg.priority * 20);
  }

  // 2. Task preferred model/provider
  if (taskPref.preferred_provider && model.provider === taskPref.preferred_provider) {
    score += 30;
  }
  if (taskPref.preferred_model_id && model.model_id === taskPref.preferred_model_id) {
    score += 60;
  }
  if (providerCfg.defaultModel && model.model_id === providerCfg.defaultModel) {
    score += 20;
  }

  // 3. JSON / Structured output capability
  if (requireJson || taskPref.require_json) {
    score += model.supports_json ? 28 : -10;
  }

  // 4. Strategy alignment
  const idLower = model.model_id.toLowerCase();
  const isFastSlug =
    idLower.includes("flash") ||
    idLower.includes("instant") ||
    idLower.includes("8b") ||
    idLower.includes("mini");
  const isStrongSlug =
    idLower.includes("70b") ||
    idLower.includes("72b") ||
    idLower.includes("pro") ||
    idLower.includes("2.5") ||
    idLower.includes("r1") ||
    idLower.includes("qwen") ||
    idLower.includes("llama-3.3") ||
    idLower.includes("deepseek");

  switch (taskPref.selection_strategy) {
    case "fast_structured":
      if (model.provider === "groq") score += 18;
      if (isFastSlug) score += 14;
      if (model.avg_latency_ms > 0 && model.avg_latency_ms < 1500) score += 10;
      break;
    case "strong_text":
    case "deep_reasoning":
      if (isStrongSlug) score += 20;
      if (model.context_length >= 100000) score += 18;
      else if (model.context_length >= 32000) score += 10;
      break;
    case "creative_writing":
      if (isStrongSlug) score += 15;
      if (model.context_length >= 32000) score += 10;
      break;
    case "reliable_json":
      if (model.supports_json) score += 20;
      if (model.context_length >= 16384) score += 8;
      break;
    case "instruction_following":
      if (idLower.includes("instruct") || idLower.includes("flash") || idLower.includes("versatile")) {
        score += 12;
      }
      break;
  }

  // 5. Context length requirement check
  if (model.context_length >= taskPref.min_context_length) {
    score += 10;
  } else if (model.context_length > 0) {
    score -= 15;
  }

  // 6. Reliability & health telemetry
  const total = model.success_count + model.failure_count;
  if (total > 0) {
    const rate = model.success_count / total;
    score += Math.round(rate * 20);
  }
  score -= model.consecutive_failures * 15;

  // Prefer strictly free (:free) over generic when OpenRouter is prioritized
  if (model.pricing_type === "free") {
    score += 4;
  }

  return score;
}

export function selectEligibleModelsForTask(params: {
  models: DiscoveredAiModel[];
  providerConfigs: ProviderRuntimeConfig[];
  taskPref: AiTaskPreference;
  routingConfig: AiRoutingConfig;
  preferredProvider?: AiProviderName;
  requireJson?: boolean;
  nowMs?: number;
}): DiscoveredAiModel[] {
  const nowMs = params.nowMs ?? Date.now();
  const cfgMap = new Map(params.providerConfigs.map((c) => [c.provider, c]));
  const seenKeys = new Set<string>();

  const eligible = params.models.filter((m) => {
    const cfg = cfgMap.get(m.provider);
    if (!cfg || !cfg.enabled || !cfg.apiKey) return false;
    if (!m.enabled || !m.supports_text) return false;

    // Strict FREE MODE enforcement
    if (params.routingConfig.free_mode && !isModelFreeEligible(m)) {
      return false;
    }

    // Skip permanently unavailable models
    if (m.availability_status === "unavailable") return false;

    // Skip rate-limited or cooled-down models until cooldown expires
    if (
      (m.availability_status === "rate_limited" || m.availability_status === "cooldown") &&
      m.cooldown_until
    ) {
      const cdMs = new Date(m.cooldown_until).getTime();
      if (!Number.isNaN(cdMs) && cdMs > nowMs) return false;
    }

    if (params.taskPref.require_vision && !m.supports_vision) return false;
    if (params.taskPref.require_tools && !m.supports_tools) return false;
    if (m.context_length > 0 && m.context_length < 2048) return false;

    const dedupKey = `${m.provider}:${m.model_id}`;
    if (seenKeys.has(dedupKey)) return false;
    seenKeys.add(dedupKey);

    return true;
  });

  const scored = eligible.map((m) => ({
    model: m,
    score: scoreModelForTask(
      m,
      cfgMap.get(m.provider)!,
      params.taskPref,
      Boolean(params.requireJson),
      params.preferredProvider
    ),
  }));

  scored.sort((a, b) => b.score - a.score);
  return scored.map((s) => s.model);
}
