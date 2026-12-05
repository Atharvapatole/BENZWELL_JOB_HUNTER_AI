import type { AiProviderName } from "@/types/database";

export type AiPricingType = "free" | "free_tier" | "paid" | "dynamic";

export type AiModelAvailability =
  | "available"
  | "unavailable"
  | "rate_limited"
  | "cooldown";

export type AiSelectionStrategy =
  | "reliable_json"
  | "strong_text"
  | "creative_writing"
  | "fast_structured"
  | "deep_reasoning"
  | "instruction_following";

export type AiTaskKey =
  | "resume_parsing"
  | "resume_customization"
  | "cover_letter"
  | "job_matching"
  | "job_analysis"
  | "application_answers"
  | "job_search_assistance"
  | "general";

export interface DiscoveredAiModel {
  id?: string;
  provider: AiProviderName;
  model_id: string;
  model_name: string;
  pricing_type: AiPricingType;
  prompt_price: number;
  completion_price: number;
  context_length: number;
  supports_text: boolean;
  supports_json: boolean;
  supports_tools: boolean;
  supports_vision: boolean;
  enabled: boolean;
  availability_status: AiModelAvailability;
  cooldown_until: string | null;
  success_count: number;
  failure_count: number;
  consecutive_failures: number;
  avg_latency_ms: number;
  last_http_status: number | null;
  last_error: string | null;
  last_checked_at: string | null;
  last_success_at: string | null;
  metadata?: Record<string, unknown>;
}

export interface AiTaskPreference {
  task_key: AiTaskKey;
  display_name: string;
  selection_strategy: AiSelectionStrategy;
  preferred_provider: AiProviderName | null;
  preferred_model_id: string | null;
  require_json: boolean;
  require_tools: boolean;
  require_vision: boolean;
  min_context_length: number;
}

export interface AiRoutingConfig {
  free_mode: boolean;
  cooldown_minutes: number;
  auto_refresh_hours: number;
  max_consecutive_failures: number;
}

export const DEFAULT_AI_ROUTING_CONFIG: AiRoutingConfig = {
  free_mode: true,
  cooldown_minutes: 15,
  auto_refresh_hours: 6,
  max_consecutive_failures: 3,
};

export const DEFAULT_TASK_PREFERENCES: Record<AiTaskKey, AiTaskPreference> = {
  resume_parsing: {
    task_key: "resume_parsing",
    display_name: "Resume Parsing & Extraction",
    selection_strategy: "reliable_json",
    preferred_provider: null,
    preferred_model_id: null,
    require_json: true,
    require_tools: false,
    require_vision: false,
    min_context_length: 8192,
  },
  resume_customization: {
    task_key: "resume_customization",
    display_name: "Resume Customization",
    selection_strategy: "strong_text",
    preferred_provider: null,
    preferred_model_id: null,
    require_json: true,
    require_tools: false,
    require_vision: false,
    min_context_length: 8192,
  },
  cover_letter: {
    task_key: "cover_letter",
    display_name: "Cover Letter Generation",
    selection_strategy: "creative_writing",
    preferred_provider: null,
    preferred_model_id: null,
    require_json: true,
    require_tools: false,
    require_vision: false,
    min_context_length: 4096,
  },
  job_matching: {
    task_key: "job_matching",
    display_name: "Job Matching & Scoring",
    selection_strategy: "fast_structured",
    preferred_provider: null,
    preferred_model_id: null,
    require_json: true,
    require_tools: false,
    require_vision: false,
    min_context_length: 4096,
  },
  job_analysis: {
    task_key: "job_analysis",
    display_name: "Job Description Analysis",
    selection_strategy: "deep_reasoning",
    preferred_provider: null,
    preferred_model_id: null,
    require_json: true,
    require_tools: false,
    require_vision: false,
    min_context_length: 8192,
  },
  application_answers: {
    task_key: "application_answers",
    display_name: "Application Answers",
    selection_strategy: "instruction_following",
    preferred_provider: null,
    preferred_model_id: null,
    require_json: true,
    require_tools: false,
    require_vision: false,
    min_context_length: 4096,
  },
  job_search_assistance: {
    task_key: "job_search_assistance",
    display_name: "Job Search Preference Parsing",
    selection_strategy: "fast_structured",
    preferred_provider: null,
    preferred_model_id: null,
    require_json: true,
    require_tools: false,
    require_vision: false,
    min_context_length: 4096,
  },
  general: {
    task_key: "general",
    display_name: "General AI Operations",
    selection_strategy: "instruction_following",
    preferred_provider: null,
    preferred_model_id: null,
    require_json: false,
    require_tools: false,
    require_vision: false,
    min_context_length: 4096,
  },
};

export function mapOperationToTaskKey(operation: string): AiTaskKey {
  const op = operation.toLowerCase();
  if (op.includes("resume_extraction") || op.includes("resume_pars")) return "resume_parsing";
  if (op.includes("prepare_application") || op.includes("resume_custom")) return "resume_customization";
  if (op.includes("cover_letter")) return "cover_letter";
  if (op.includes("match")) return "job_matching";
  if (op.includes("analy")) return "job_analysis";
  if (op.includes("answer")) return "application_answers";
  if (op.includes("parse_job_preferences") || op.includes("search")) return "job_search_assistance";
  return "general";
}
