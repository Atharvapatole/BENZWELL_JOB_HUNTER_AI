import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { normalizeUrl } from "@/lib/utils";
import { remotiveAdapter } from "./adapters/remotive";
import { arbeitnowAdapter } from "./adapters/arbeitnow";
import { theMuseAdapter } from "./adapters/themuse";
import { greenhouseAdapter } from "./adapters/greenhouse";
import { leverAdapter } from "./adapters/lever";
import { adzunaAdapter } from "./adapters/adzuna";
import type { DiscoveredJobInput, DiscoverySearchQuery, JobSourceAdapter } from "./adapters/types";
import { enrichDiscoveredJob } from "./extractor";
import {
  DEFAULT_MATCHING_WEIGHTS,
  type MatchingWeights,
  scoreJobMatch,
} from "./matcher";
import type { JobPreferences, JobRecord, StructuredResume } from "@/types/database";
import { ensureInterviewPreparationForJob } from "@/lib/interview/generator";

const ADAPTER_REGISTRY: Record<string, JobSourceAdapter> = {
  remotive: remotiveAdapter,
  arbeitnow: arbeitnowAdapter,
  themuse: theMuseAdapter,
  greenhouse: greenhouseAdapter,
  lever: leverAdapter,
  adzuna: adzunaAdapter,
};

export interface DiscoveryRunSummary {
  discoveredCount: number;
  matchedCount: number;
  relevantCount: number;
  excellentCount: number;
  goodCount: number;
  filteredOutCount: number;
  dreamMatchesCount: number;
  sourcesQueried: string[];
  sourceErrors: Record<string, string>;
  taskId: string | null;
  discoveryTaskId: string | null;
}

export interface UserReadinessResult {
  ready: boolean;
  code?: "PROFILE_NOT_FOUND" | "ACCOUNT_SUSPENDED" | "RESUME_MISSING" | "PREFERENCES_INCOMPLETE";
  message?: string;
  resume?: StructuredResume | null;
  preferences?: Partial<JobPreferences>;
}

export async function validateUserReadinessForDiscovery(
  admin: SupabaseClient,
  userId: string
): Promise<UserReadinessResult> {
  const [{ data: profile }, { data: prefsRow }, { data: resumes }] = await Promise.all([
    admin
      .from("profiles")
      .select("id, account_status, automation_suspended, onboarding_completed")
      .eq("id", userId)
      .maybeSingle(),
    admin.from("job_preferences").select("*").eq("user_id", userId).maybeSingle(),
    admin
      .from("resumes")
      .select("id, structured_resume, extracted_content, is_primary")
      .eq("user_id", userId)
      .order("is_primary", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(1),
  ]);

  if (!profile) {
    return {
      ready: false,
      code: "PROFILE_NOT_FOUND",
      message: "User profile not found. Please complete onboarding before scanning for jobs.",
    };
  }

  if (profile.account_status === "suspended") {
    return {
      ready: false,
      code: "ACCOUNT_SUSPENDED",
      message: "Your account is currently suspended.",
    };
  }

  const primaryResume = resumes?.[0];
  const structured = (primaryResume?.structured_resume || null) as StructuredResume | null;
  const hasParsedResume = Boolean(
    primaryResume &&
      ((structured &&
        ((structured.skills?.length || 0) > 0 ||
          (structured.experience?.length || 0) > 0 ||
          (structured.education?.length || 0) > 0 ||
          (structured.projects?.length || 0) > 0)) ||
        (primaryResume.extracted_content && primaryResume.extracted_content.trim().length > 30))
  );

  if (!hasParsedResume) {
    return {
      ready: false,
      code: "RESUME_MISSING",
      message:
        "Please upload and parse your resume in Resume Studio (or Onboarding) first so BENZWELL AI can match jobs to your actual background.",
    };
  }

  const preferences = (prefsRow || {}) as Partial<JobPreferences>;
  const hasPrefs =
    (preferences.job_titles?.length || 0) > 0 ||
    (preferences.skills?.length || 0) > 0 ||
    (preferences.job_categories?.length || 0) > 0;

  if (!hasPrefs) {
    return {
      ready: false,
      code: "PREFERENCES_INCOMPLETE",
      message:
        "Please configure your target job titles, categories, or skills in Settings before running job discovery.",
    };
  }

  return {
    ready: true,
    resume: structured,
    preferences,
  };
}

export async function loadAdminMatchingWeights(
  admin: SupabaseClient
): Promise<MatchingWeights> {
  const { data } = await admin
    .from("admin_settings")
    .select("setting_value")
    .eq("setting_key", "matching_weights")
    .maybeSingle();

  if (!data?.setting_value || typeof data.setting_value !== "object") {
    return { ...DEFAULT_MATCHING_WEIGHTS };
  }
  const v = data.setting_value as Record<string, unknown>;
  return {
    skills: Number(v.skills) || DEFAULT_MATCHING_WEIGHTS.skills,
    title: Number(v.title) || DEFAULT_MATCHING_WEIGHTS.title,
    experience: Number(v.experience) || DEFAULT_MATCHING_WEIGHTS.experience,
    description: Number(v.description) || DEFAULT_MATCHING_WEIGHTS.description,
    location: Number(v.location) || DEFAULT_MATCHING_WEIGHTS.location,
    education: Number(v.education) || DEFAULT_MATCHING_WEIGHTS.education,
    salary_employment:
      Number(v.salary_employment) || DEFAULT_MATCHING_WEIGHTS.salary_employment,
  };
}

export function buildPersonalizedSearchQuery(
  resume: StructuredResume | null,
  preferences: Partial<JobPreferences>
): DiscoverySearchQuery {
  const rawTerms = [
    ...(preferences.job_titles || []),
    ...(preferences.skills || []).slice(0, 6),
    ...(resume?.skills || []).slice(0, 6),
    ...(resume?.experience || []).map((e) => e.role).filter(Boolean).slice(0, 3),
    ...(preferences.job_categories || []).slice(0, 3),
  ];

  const seen = new Set<string>();
  const keywords: string[] = [];
  for (const term of rawTerms) {
    const clean = term.trim();
    if (clean.length < 2) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    keywords.push(clean);
  }

  return {
    keywords: keywords.slice(0, 14),
    dreamCompanies: (preferences.dream_companies || []).filter((c) => c.trim().length > 0),
    locations: (preferences.preferred_locations || [])
      .map((l) => l.city || l.country)
      .filter((x): x is string => Boolean(x && x.trim())),
    remoteOnly: preferences.remote_preference === "remote",
    limit: 30,
  };
}

async function updateDiscoveryProgress(
  admin: SupabaseClient,
  discoveryTaskId: string | null,
  step: string,
  message: string,
  percent: number
): Promise<void> {
  if (!discoveryTaskId) return;
  await admin
    .from("job_discovery_tasks")
    .update({
      progress_step: step,
      progress_message: message,
      progress_percent: percent,
    })
    .eq("id", discoveryTaskId);
}

async function updateSourceHealth(
  admin: SupabaseClient,
  sourceKey: string,
  jobCount: number,
  errorMsg?: string
): Promise<void> {
  const nowIso = new Date().toISOString();
  const { data: current } = await admin
    .from("job_source_configs")
    .select("consecutive_failures, total_jobs_fetched")
    .eq("source_key", sourceKey)
    .maybeSingle();

  if (errorMsg) {
    const failures = Number(current?.consecutive_failures || 0) + 1;
    const isRateLimited = errorMsg.includes("429") || errorMsg.toLowerCase().includes("rate");
    const rateLimitedUntil = isRateLimited
      ? new Date(Date.now() + 15 * 60 * 1000).toISOString()
      : null;

    const { error: updErr } = await admin
      .from("job_source_configs")
      .update({
        last_error: errorMsg,
        last_sync_at: nowIso,
        last_job_count: jobCount,
        consecutive_failures: failures,
        health_status: isRateLimited ? "rate_limited" : failures >= 3 ? "down" : "degraded",
        rate_limited_until: rateLimitedUntil,
      })
      .eq("source_key", sourceKey);

    if (updErr && updErr.message.includes("column")) {
      await admin
        .from("job_source_configs")
        .update({ last_error: errorMsg, last_sync_at: nowIso })
        .eq("source_key", sourceKey);
    }
  } else {
    const prevTotal = Number(current?.total_jobs_fetched || 0);
    const { error: updErr } = await admin
      .from("job_source_configs")
      .update({
        last_error: null,
        last_sync_at: nowIso,
        last_success_at: nowIso,
        last_job_count: jobCount,
        total_jobs_fetched: prevTotal + jobCount,
        consecutive_failures: 0,
        rate_limited_until: null,
        health_status: "healthy",
      })
      .eq("source_key", sourceKey);

    if (updErr && updErr.message.includes("column")) {
      await admin
        .from("job_source_configs")
        .update({ last_error: null, last_sync_at: nowIso })
        .eq("source_key", sourceKey);
    }
  }
}

export async function runJobDiscoveryForUser(
  userId: string,
  options?: {
    admin?: SupabaseClient;
    discoveryTaskId?: string | null;
    adaptersOverride?: JobSourceAdapter[];
    weightsOverride?: Partial<MatchingWeights>;
  }
): Promise<DiscoveryRunSummary> {
  const admin = options?.admin ?? getSupabaseAdminClient();
  if (!admin) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is required for job discovery persistence.");
  }

  const discoveryTaskId = options?.discoveryTaskId ?? null;

  await updateDiscoveryProgress(
    admin,
    discoveryTaskId,
    "loading_profile",
    "Loading your uploaded resume and job preferences...",
    10
  );

  // Validate profile, resume, and preferences before searching
  const readiness = await validateUserReadinessForDiscovery(admin, userId);
  if (!readiness.ready) {
    throw new Error(readiness.message || "Profile setup incomplete for job discovery.");
  }

  const preferences = readiness.preferences || {};
  const resume = readiness.resume || null;

  // Record task in ai_tasks timeline as well for overview activity feed
  const { data: taskRow } = await admin
    .from("ai_tasks")
    .insert({
      user_id: userId,
      task_type: "job_discovery_run",
      status: "running",
      started_at: new Date().toISOString(),
      input_data: { step: "Validating resume & searching sources", discoveryTaskId },
    })
    .select("id")
    .single();

  const taskId = taskRow?.id ?? null;

  try {
    const query = buildPersonalizedSearchQuery(resume, preferences);
    if (query.keywords.length === 0) {
      throw new Error(
        "No target roles or skills found on your profile or resume. Please add skills/job titles before scanning."
      );
    }

    const weights = options?.weightsOverride
      ? { ...DEFAULT_MATCHING_WEIGHTS, ...options.weightsOverride }
      : await loadAdminMatchingWeights(admin);

    await updateDiscoveryProgress(
      admin,
      discoveryTaskId,
      "searching_sources",
      "Searching authorized job boards and company feeds...",
      30
    );

    let activeAdapters: JobSourceAdapter[];
    if (options?.adaptersOverride) {
      activeAdapters = options.adaptersOverride;
    } else {
      const { data: sourceConfigs } = await admin
        .from("job_source_configs")
        .select("*")
        .eq("enabled", true);

      const nowMs = Date.now();
      const enabledKeys = (sourceConfigs || [])
        .filter((s) => {
          const until = (s as { rate_limited_until?: string | null }).rate_limited_until;
          return !until || new Date(until).getTime() <= nowMs;
        })
        .map((s) => s.source_key);

      activeAdapters = enabledKeys
        .map((k) => ADAPTER_REGISTRY[k])
        .filter((a): a is JobSourceAdapter => Boolean(a));
    }

    const results = await Promise.all(activeAdapters.map((a) => a.search(query)));

    const sourceErrors: Record<string, string> = {};
    const rawDiscovered: DiscoveredJobInput[] = [];
    const sourcesQueried: string[] = [];

    for (const r of results) {
      sourcesQueried.push(r.source);
      if (r.error) {
        sourceErrors[r.source] = r.error;
      }
      await updateSourceHealth(admin, r.source, r.jobs.length, r.error);
      rawDiscovered.push(...r.jobs);
    }

    await updateDiscoveryProgress(
      admin,
      discoveryTaskId,
      "extracting_jobs",
      `Extracted ${rawDiscovered.length} listings. Removing duplicates & expired posts...`,
      50
    );

    // Enrich + Deduplicate by normalized URL AND company+title+location fingerprint
    const seenUrls = new Set<string>();
    const seenFingerprints = new Set<string>();
    const deduped: Array<ReturnType<typeof enrichDiscoveredJob> & { normalized_url: string }> = [];

    for (const item of rawDiscovered) {
      if (!item.application_url || !item.title || !item.company) continue;
      const enriched = enrichDiscoveredJob(item);
      if (enriched.isExpired) continue;

      const norm = normalizeUrl(enriched.application_url);
      if (seenUrls.has(norm) || seenFingerprints.has(enriched.fingerprint)) continue;
      seenUrls.add(norm);
      seenFingerprints.add(enriched.fingerprint);
      deduped.push({ ...enriched, normalized_url: norm });
    }

    let upsertedJobs: JobRecord[] = [];
    if (deduped.length > 0) {
      const nowIso = new Date().toISOString();
      const payload = deduped.map((j) => ({
        source: j.source,
        source_job_id: j.source_job_id,
        normalized_url: j.normalized_url,
        fingerprint: j.fingerprint,
        title: j.title.slice(0, 240),
        company: j.company.slice(0, 180),
        company_website: j.company_website || null,
        company_logo: j.company_logo || null,
        description: j.description || "",
        requirements: j.requirements || [],
        location: j.location || "Remote",
        country: j.country || null,
        is_remote: Boolean(j.is_remote),
        salary: j.salary || null,
        salary_min: j.salary_min ?? null,
        salary_max: j.salary_max ?? null,
        salary_currency: j.salary_currency || "USD",
        job_type: j.job_type || "Full-time",
        experience: j.experience || null,
        application_url: j.application_url,
        application_method: j.application_method,
        posted_at: j.posted_at || null,
        last_verified_at: nowIso,
        status: "active",
        raw_metadata: j.raw_metadata || {},
      }));

      let { data: saved, error: jobUpsertErr } = await admin
        .from("jobs")
        .upsert(payload, { onConflict: "normalized_url" })
        .select("*");

      // Graceful fallback if migration 006 fingerprint column hasn't been created yet
      if (jobUpsertErr && jobUpsertErr.message.includes("fingerprint")) {
        const legacyPayload = payload.map((item) => {
          const clone = { ...item } as Record<string, unknown>;
          delete clone.fingerprint;
          return clone;
        });
        const retry = await admin
          .from("jobs")
          .upsert(legacyPayload, { onConflict: "normalized_url" })
          .select("*");
        saved = retry.data;
        jobUpsertErr = retry.error;
      }

      if (jobUpsertErr) {
        throw new Error(`Failed saving discovered jobs: ${jobUpsertErr.message}`);
      }
      upsertedJobs = (saved || []) as JobRecord[];
    }

    await updateDiscoveryProgress(
      admin,
      discoveryTaskId,
      "filtering_jobs",
      "Applying eligibility rules & scoring jobs against your resume...",
      75
    );

    let relevantCount = 0;
    let excellentCount = 0;
    let goodCount = 0;
    let filteredOutCount = 0;
    let dreamMatchesCount = 0;

    const matchRows = upsertedJobs.map((job) => {
      const computed = scoreJobMatch({ job, resume, preferences, weights });
      if (computed.eligible && computed.match_score >= 50) {
        relevantCount++;
        if (computed.match_score >= 80) excellentCount++;
        else if (computed.match_score >= 65) goodCount++;
        if (computed.is_dream_company) dreamMatchesCount++;
      } else {
        filteredOutCount++;
      }
      return {
        user_id: userId,
        job_id: job.id,
        ...computed,
      };
    });

    await updateDiscoveryProgress(
      admin,
      discoveryTaskId,
      "saving_results",
      `Saving ${relevantCount} qualifying matches (${filteredOutCount} irrelevant filtered)...`,
      92
    );

    if (matchRows.length > 0) {
      const { error: matchErr } = await admin
        .from("job_matches")
        .upsert(matchRows, { onConflict: "user_id,job_id" });

      if (matchErr && matchErr.message.includes("column")) {
        // Legacy column fallback if migration 006 is pending
        const legacyMatches = matchRows.map((m) => ({
          user_id: m.user_id,
          job_id: m.job_id,
          match_score: m.match_score,
          skills_score: m.skills_score,
          experience_score: m.experience_score,
          education_score: m.education_score,
          location_score: m.location_score,
          salary_score: m.salary_score,
          is_dream_company: m.is_dream_company,
          matched_skills: m.matched_skills,
          missing_skills: m.missing_skills,
          match_explanation: m.match_explanation,
        }));
        await admin
          .from("job_matches")
          .upsert(legacyMatches, { onConflict: "user_id,job_id" });
      }
    }

    await admin
      .from("job_preferences")
      .update({ last_run_at: new Date().toISOString() })
      .eq("user_id", userId);

    // Non-blocking Interview Coach auto-preparation for top qualifying matches
    const topQualifyingJobs = matchRows
      .filter((m) => m.eligible && m.match_score >= 70)
      .sort((a, b) => b.match_score - a.match_score)
      .slice(0, 2);

    for (const topMatch of topQualifyingJobs) {
      try {
        await ensureInterviewPreparationForJob({
          admin,
          userId,
          jobId: topMatch.job_id,
          generationSource: "auto_discovery",
          sendTelegramNotification: false,
        });
      } catch {
        // Non-blocking: discovery must remain resilient if AI interview generation fails
      }
    }

    const summary: DiscoveryRunSummary = {
      discoveredCount: upsertedJobs.length,
      matchedCount: matchRows.length,
      relevantCount,
      excellentCount,
      goodCount,
      filteredOutCount,
      dreamMatchesCount,
      sourcesQueried,
      sourceErrors,
      taskId,
      discoveryTaskId,
    };

    if (taskId) {
      await admin
        .from("ai_tasks")
        .update({
          status: "completed",
          completed_at: new Date().toISOString(),
          result_data: summary,
        })
        .eq("id", taskId);
    }

    return summary;
  } catch (err) {
    if (taskId) {
      await admin
        .from("ai_tasks")
        .update({
          status: "failed",
          completed_at: new Date().toISOString(),
          error_message: err instanceof Error ? err.message : "Discovery failed",
        })
        .eq("id", taskId);
    }
    throw err;
  }
}
