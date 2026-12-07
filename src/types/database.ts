export type UserRole = "user" | "superadmin";
export type AccountStatus = "active" | "suspended";

export interface Profile {
  id: string;
  full_name: string;
  email: string;
  mobile: string;
  role: UserRole;
  account_status: AccountStatus;
  automation_suspended: boolean;
  onboarding_completed: boolean;
  last_active_at: string;
  created_at: string;
  updated_at: string;
}

export interface StructuredWorkExperience {
  company: string;
  role: string;
  duration: string;
  location?: string;
  highlights: string[];
}

export interface StructuredEducation {
  institution: string;
  degree: string;
  field?: string;
  year?: string;
}

export interface StructuredProject {
  name: string;
  description: string;
  technologies: string[];
}

export interface StructuredResume {
  full_name: string;
  email: string;
  phone: string;
  location?: string;
  summary: string;
  skills: string[];
  experience: StructuredWorkExperience[];
  previous_companies: string[];
  education: StructuredEducation[];
  certifications: string[];
  projects: StructuredProject[];
  achievements: string[];
  years_of_experience?: number;
}

export interface ResumeRecord {
  id: string;
  user_id: string;
  original_file_path: string;
  file_name: string;
  file_size: number;
  mime_type: string;
  extracted_content: string;
  structured_resume: StructuredResume;
  is_primary: boolean;
  created_at: string;
  updated_at: string;
}

export interface PreferredLocation {
  country: string;
  state?: string;
  city?: string;
}

export type RemotePreference = "any" | "remote" | "hybrid" | "onsite" | "international";

export interface JobPreferences {
  id: string;
  user_id: string;
  job_categories: string[];
  job_titles: string[];
  skills: string[];
  dream_companies: string[];
  priority_companies: string[];
  search_only_dream_companies: boolean;
  excluded_companies: string[];
  excluded_categories: string[];
  preferred_locations: PreferredLocation[];
  remote_preference: RemotePreference;
  experience_level: string;
  minimum_salary: number | null;
  maximum_salary: number | null;
  currency: string;
  salary_negotiable: boolean;
  employment_types: string[];
  notice_period: string;
  custom_prompt: string;
  daily_application_limit: number;
  min_match_score: number;
  auto_search_enabled: boolean;
  auto_prepare_enabled: boolean;
  auto_apply_enabled: boolean;
  agent_active: boolean;
  preferred_timezone: string;
  search_schedule_time: string;
  last_run_at: string | null;
  next_run_at: string | null;
  created_at: string;
  updated_at: string;
}

export type ApplicationMethod = "official_api" | "browser_extension" | "external_redirect";
export type JobStatus = "active" | "expired" | "closed";

export interface JobRecord {
  id: string;
  source: string;
  source_job_id: string;
  normalized_url: string;
  fingerprint?: string | null;
  title: string;
  company: string;
  company_website: string | null;
  company_logo: string | null;
  description: string;
  requirements: string[];
  location: string;
  country: string | null;
  is_remote: boolean;
  salary: string | null;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string | null;
  job_type: string;
  experience: string | null;
  application_url: string;
  application_method: ApplicationMethod;
  posted_at: string | null;
  discovered_at: string;
  last_verified_at: string;
  expires_at: string | null;
  status: JobStatus;
}

export type MatchTier = "excellent" | "good" | "possible" | "low" | "ineligible";

export interface MatchExplanationDetails {
  reasons: string[];
  missing_qualifications: string[];
  skill_gaps: string[];
  matched_title: boolean;
  location_compatible: boolean;
  experience_compatible: boolean;
}

export interface JobMatchRecord {
  id: string;
  user_id: string;
  job_id: string;
  match_score: number;
  skills_score: number;
  title_score?: number;
  experience_score: number;
  description_score?: number;
  education_score: number;
  location_score: number;
  salary_score: number;
  match_tier?: MatchTier;
  eligible?: boolean;
  rejection_reason?: string | null;
  is_dream_company: boolean;
  match_explanation: string;
  explanation_details?: MatchExplanationDetails;
  matched_skills: string[];
  missing_skills: string[];
  created_at: string;
  updated_at: string;
  job?: JobRecord;
}

export const APPLICATION_STATUSES = [
  "Discovered",
  "Analysing",
  "Matched",
  "Preparing",
  "Awaiting Approval",
  "Ready to Apply",
  "Applying",
  "Applied",
  "Application Failed",
  "Manual Action Required",
  "Interview",
  "Rejected",
  "Withdrawn",
  "Offer Received",
] as const;

export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export interface PreparedAnswer {
  question: string;
  answer: string;
  requires_user_review: boolean;
}

export interface ApplicationRecord {
  id: string;
  user_id: string;
  job_id: string;
  resume_version_id: string | null;
  resume_version_path: string | null;
  cover_letter: string;
  prepared_answers: PreparedAnswer[];
  application_status: ApplicationStatus;
  submission_method: ApplicationMethod;
  submission_reference: string | null;
  confirmation_data: Record<string, unknown>;
  error_message: string | null;
  retry_count: number;
  submitted_at: string | null;
  created_at: string;
  updated_at: string;
  job?: JobRecord;
}

export interface ApplicationLogRecord {
  id: string;
  application_id: string;
  user_id: string;
  event: string;
  details: Record<string, unknown>;
  created_at: string;
}

export interface TelegramConnection {
  id: string;
  user_id: string;
  telegram_chat_id: string | null;
  telegram_user_id?: string | null;
  telegram_username: string | null;
  telegram_first_name: string | null;
  connected: boolean;
  is_active?: boolean;
  connected_at: string | null;
  verified_at?: string | null;
  disconnected_at: string | null;
  last_error?: string | null;
}

export interface NotificationPreferences {
  id: string;
  user_id: string;
  telegram_daily_enabled: boolean;
  report_time: string;
  timezone: string;
  include_job_details: boolean;
  include_failed_apps: boolean;
  include_dream_companies: boolean;
  include_stats: boolean;
  instant_alerts_enabled: boolean;
}

export type AiProviderName = "openrouter" | "groq" | "gemini";

export interface ProviderHealthRecord {
  id: string;
  provider: AiProviderName;
  enabled: boolean;
  priority: number;
  default_model: string;
  daily_request_limit: number;
  status: "healthy" | "degraded" | "down" | "unconfigured";
  last_checked_at: string | null;
  last_discovery_at?: string | null;
  available_models_count?: number;
  free_models_count?: number;
  failed_models_count?: number;
  avg_latency_ms: number;
  error_count_today: number;
  last_error: string | null;
}

export interface JobSourceConfigRecord {
  id: string;
  source_key: string;
  display_name: string;
  enabled: boolean;
  rate_limit_per_min: number;
  max_jobs_per_run: number;
  config: Record<string, unknown>;
  last_sync_at: string | null;
  last_success_at?: string | null;
  last_job_count?: number;
  total_jobs_fetched?: number;
  consecutive_failures?: number;
  rate_limited_until?: string | null;
  health_status?: "healthy" | "degraded" | "down" | "rate_limited";
  last_error: string | null;
}

export type DiscoveryTaskStatus =
  | "pending"
  | "processing"
  | "completed"
  | "failed"
  | "retry_scheduled"
  | "needs_setup";

export interface JobDiscoveryTaskRecord {
  id: string;
  user_id: string;
  scheduler_run_id: string | null;
  trigger_source: string;
  schedule_date: string;
  idempotency_key: string;
  status: DiscoveryTaskStatus;
  progress_step: string;
  progress_message: string;
  progress_percent: number;
  retry_count: number;
  max_retries: number;
  next_retry_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  discovered_count: number;
  relevant_count: number;
  excellent_count: number;
  good_count: number;
  dream_count: number;
  source_summary: Record<string, unknown>;
  report_sent: boolean;
  report_error: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface SchedulerRunRecord {
  id: string;
  schedule_date: string;
  run_key: string;
  trigger_source: string;
  timezone: string;
  status: "running" | "completed" | "partial" | "failed" | "skipped";
  eligible_users_count: number;
  tasks_created_count: number;
  tasks_completed_count: number;
  tasks_failed_count: number;
  reports_sent_count: number;
  reports_failed_count: number;
  is_catchup: boolean;
  error_message: string | null;
  details: Record<string, unknown>;
  started_at: string;
  completed_at: string | null;
  created_at: string;
}

export interface UserJobScheduleRecord {
  id: string;
  user_id: string;
  enabled: boolean;
  scheduled_time: string;
  timezone: string;
  next_run_at: string | null;
  last_run_at: string | null;
  created_at: string;
  updated_at: string;
}

export type ScheduledRunStatus = "pending" | "running" | "completed" | "failed";

export interface ScheduledJobRunRecord {
  id: string;
  user_id: string;
  execution_date: string;
  status: ScheduledRunStatus;
  trigger_source: string;
  idempotency_key: string;
  qstash_message_id: string | null;
  locked_by: string | null;
  locked_until: string | null;
  started_at: string | null;
  completed_at: string | null;
  jobs_discovered: number;
  relevant_jobs: number;
  applications_submitted: number;
  applications_prepared: number;
  applications_failed: number;
  telegram_report_sent: boolean;
  error_message: string | null;
  retry_count: number;
  created_at: string;
  updated_at: string;
}

export interface SchedulerHeartbeatRecord {
  id: string;
  last_triggered_at: string;
  status: "ok" | "partial" | "error" | "paused";
  processed_users: number;
  queued_users: number;
  recovered_users: number;
  source: string;
  error_message: string | null;
  created_at: string;
}

export interface JobExecutionLogRecord {
  id: string;
  execution_id: string;
  user_id: string;
  event_type: string;
  message: string;
  metadata: Record<string, unknown>;
  created_at: string;
}
