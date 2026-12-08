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

export type InterviewDifficulty = "Beginner" | "Intermediate" | "Advanced" | "Expert";

export type InterviewQuestionCategory =
  | "hr"
  | "technical"
  | "behavioral"
  | "situational"
  | "company"
  | "role"
  | "experience"
  | "problem_solving"
  | "communication"
  | "leadership";

export type InterviewType =
  | "mixed"
  | "technical"
  | "hr"
  | "behavioral"
  | "situational"
  | "company"
  | "role"
  | "problem_solving"
  | "communication"
  | "leadership";

export interface CompanyIntelligenceSource {
  title: string;
  url: string;
  retrieved_at: string;
}

export interface CompanyIntelligence {
  company_name: string;
  research_status: "verified" | "partial" | "limited";
  limitation_note: string | null;
  verified_facts: {
    overview: string;
    industry: string;
    business_model: string;
    products_services: string[];
    mission_values: string;
    recent_developments: string[];
  };
  ai_preparation_suggestions: {
    role_summary: string;
    possible_interview_topics: string[];
    role_specific_focus_areas: string[];
  };
  sources: CompanyIntelligenceSource[];
  retrieved_at: string;
}

export interface InterviewPreparationRecord {
  id: string;
  user_id: string;
  job_id: string | null;
  application_id: string | null;
  resume_id: string | null;
  company_name: string;
  job_title: string;
  location: string | null;
  difficulty: InterviewDifficulty;
  generation_source: "manual" | "auto_discovery" | "auto_application";
  status: "generating" | "ready" | "failed";
  company_intelligence: CompanyIntelligence;
  role_analysis: Record<string, unknown>;
  question_count: number;
  error_message: string | null;
  notified_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface InterviewQuestionRecord {
  id: string;
  user_id: string;
  preparation_id: string | null;
  session_id: string | null;
  order_index: number;
  category: InterviewQuestionCategory;
  difficulty: InterviewDifficulty;
  question_text: string;
  skill_evaluated: string;
  why_it_matters: string;
  suggested_structure: string;
  relevant_resume_experience: string;
  sample_answer: string;
  needs_user_context: boolean;
  context_prompt: string | null;
  saved_for_practice: boolean;
  created_at: string;
}

export type CoachGender = "female" | "male";

export type ExperienceLevel = "Fresher" | "Entry-Level" | "Intermediate" | "Experienced";

export type SetupDifficulty = "Easy" | "Medium" | "Hard";

export type SetupInterviewType = "HR" | "Technical" | "Behavioral" | "Managerial" | "General" | "Custom";

export type CareerAgentState =
  | "IDLE"
  | "LISTENING"
  | "THINKING"
  | "SPEAKING"
  | "SUCCESS"
  | "ERROR"
  | "PAUSED";

export type AvatarQualityMode = "high" | "balanced" | "performance";

export interface CareerAgentMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  intent?: string;
  mood?: "success" | "neutral" | "thinking";
  suggestedFollowups?: string[];
  recommendedAction?: string | null;
  dataUsed?: string[];
  timestamp: string;
}

export type LiveInterviewState =
  | "INITIALIZING"
  | "READY"
  | "COACH_SPEAKING"
  | "WAITING_FOR_USER"
  | "USER_SPEAKING"
  | "TRANSCRIBING"
  | "AI_THINKING"
  | "FOLLOW_UP"
  | "INTERVIEW_COMPLETED"
  | "ERROR";

export interface ConversationTurn {
  id: string;
  role: "coach" | "user";
  text: string;
  language: string;
  stage: string;
  questionNumber: number;
  isFollowUp?: boolean;
  answerMode?: "text" | "voice";
  questionId?: string | null;
  rubricScore?: number | null;
  timestamp: string;
}

export interface InterviewSessionRecord {
  id: string;
  user_id: string;
  preparation_id: string | null;
  job_id: string | null;
  title: string;
  company_name: string;
  job_title: string;
  interview_type: InterviewType;
  difficulty: InterviewDifficulty;
  mode: "text" | "voice";
  duration_minutes: number;
  question_count: number;
  current_index: number;
  status: "active" | "paused" | "completed" | "abandoned";
  focus_weaknesses: string[];
  coach_gender?: CoachGender;
  language?: string;
  experience_level?: ExperienceLevel;
  setup_difficulty?: SetupDifficulty;
  setup_interview_type?: SetupInterviewType;
  industry?: string | null;
  custom_topic?: string | null;
  live_state?: LiveInterviewState;
  interview_stage?: string;
  current_question_number?: number;
  conversation_history?: ConversationTurn[];
  config_snapshot?: Record<string, unknown>;
  overall_score: number | null;
  technical_score: number | null;
  communication_score: number | null;
  behavioral_score: number | null;
  report_summary: Record<string, unknown>;
  started_at: string;
  paused_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface StarAnalysisResult {
  applicable: boolean;
  situation_present: boolean;
  task_present: boolean;
  action_present: boolean;
  result_present: boolean;
  missing_components: Array<"Situation" | "Task" | "Action" | "Result">;
  feedback: string;
  improved_star_example: string;
}

export interface InterviewAnswerRecord {
  id: string;
  user_id: string;
  session_id: string;
  question_id: string;
  answer_mode: "text" | "voice";
  answer_text: string;
  transcript_confidence: number | null;
  audio_duration_seconds: number | null;
  retain_audio_consent: boolean;
  audio_metadata: Record<string, unknown>;
  saved_improved_answer: string | null;
  created_at: string;
  updated_at: string;
}

export interface InterviewEvaluationRecord {
  id: string;
  user_id: string;
  session_id: string;
  question_id: string;
  answer_id: string;
  category: string;
  total_score: number;
  category_scores: {
    relevance: number;
    technical_accuracy: number;
    clarity: number;
    communication: number;
    structure: number;
    practical_examples: number;
  };
  max_weights: {
    relevance: number;
    technical_accuracy: number;
    clarity: number;
    communication: number;
    structure: number;
    practical_examples: number;
  };
  strengths: string[];
  missing_points: string[];
  improvements: string[];
  suggested_structure: string;
  improved_answer: string;
  next_skills: string[];
  star_analysis: StarAnalysisResult;
  disclaimer: string;
  created_at: string;
}

export interface InterviewScheduleRecord {
  id: string;
  user_id: string;
  job_id: string | null;
  preparation_id: string | null;
  company_name: string;
  job_title: string;
  interview_date: string;
  interview_time: string;
  timezone: string;
  scheduled_at_utc: string;
  interview_type: string;
  location_or_link: string | null;
  notes: string | null;
  status: "Upcoming" | "Completed" | "Rescheduled" | "Cancelled";
  reminder_offsets_minutes: number[];
  created_at: string;
  updated_at: string;
}

export interface InterviewReminderRecord {
  id: string;
  user_id: string;
  schedule_id: string;
  offset_minutes: number;
  scheduled_for_utc: string;
  status: "pending" | "sent" | "cancelled" | "failed";
  idempotency_key: string;
  retry_count: number;
  sent_at: string | null;
  error_message: string | null;
  created_at: string;
}

export interface InterviewProgressRecord {
  id: string;
  user_id: string;
  completed_sessions: number;
  average_score: number;
  technical_score: number;
  communication_score: number;
  behavioral_score: number;
  weak_skills: string[];
  recurring_mistakes: string[];
  recommended_topics: Array<{ topic: string; reason: string; exercise: string }>;
  score_history: Array<{ date: string; sessionId: string; title: string; score: number }>;
  last_session_id: string | null;
  updated_at: string;
}

export interface InterviewSettingsRecord {
  id: string;
  user_id: string;
  auto_kit_on_discovery: boolean;
  auto_kit_on_application: boolean;
  auto_mock_recommendations: boolean;
  telegram_notifications_enabled: boolean;
  preferred_difficulty: InterviewDifficulty;
  default_question_count: number;
  preferred_duration_minutes: number;
  voice_enabled: boolean;
  retain_audio_consent: boolean;
  default_reminder_offsets: number[];
  avatar_quality?: AvatarQualityMode;
  avatar_model_url?: string | null;
  prefer_2d_fallback?: boolean;
  updated_at: string;
}

export type TtsProviderType = "browser_speech" | "elevenlabs" | "openai_tts" | "custom_tts";
export type SttProviderType = "browser_speech" | "groq_whisper" | "openai_whisper";
export type AvatarProviderType = "benzwell_live_2d" | "heygen_streaming" | "d_id_stream" | "custom_avatar";

export interface SuperadminInterviewConfig {
  enabled: boolean;
  auto_prep_enabled: boolean;
  default_question_count: number;
  max_question_count: number;
  max_session_duration_minutes: number;
  voice_enabled: boolean;
  telegram_notifications_enabled: boolean;
  reminders_enabled: boolean;
  tts_provider?: TtsProviderType;
  stt_provider?: SttProviderType;
  avatar_provider?: AvatarProviderType;
  default_voice_female?: string;
  default_voice_male?: string;
  supported_languages?: string[];
  default_duration_minutes?: number;
  voice_rate?: number;
  voice_pitch?: number;
  preferred_ai_model?: string;
}
