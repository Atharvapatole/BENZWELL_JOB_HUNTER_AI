import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { normalizeUrl } from "@/lib/utils";
import { remotiveAdapter } from "./adapters/remotive";
import { arbeitnowAdapter } from "./adapters/arbeitnow";
import { theMuseAdapter } from "./adapters/themuse";
import { greenhouseAdapter } from "./adapters/greenhouse";
import { leverAdapter } from "./adapters/lever";
import { adzunaAdapter } from "./adapters/adzuna";
import type { DiscoveredJobInput, DiscoverySearchQuery, JobSourceAdapter } from "./adapters/types";
import { scoreJobMatch } from "./matcher";
import type { JobPreferences, JobRecord, StructuredResume } from "@/types/database";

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
  dreamMatchesCount: number;
  sourcesQueried: string[];
  sourceErrors: Record<string, string>;
  taskId: string | null;
}

export async function runJobDiscoveryForUser(userId: string): Promise<DiscoveryRunSummary> {
  const admin = getSupabaseAdminClient();
  if (!admin) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is required for job discovery persistence.");
  }

  // Create real task record for live timeline
  const { data: taskRow } = await admin
    .from("ai_tasks")
    .insert({
      user_id: userId,
      task_type: "job_discovery_run",
      status: "running",
      started_at: new Date().toISOString(),
      input_data: { step: "Reading resume and preferences" },
    })
    .select("id")
    .single();

  const taskId = taskRow?.id ?? null;

  try {
    const [{ data: prefsRow }, { data: resumeRow }, { data: sourceConfigs }] = await Promise.all([
      admin.from("job_preferences").select("*").eq("user_id", userId).single(),
      admin
        .from("resumes")
        .select("*")
        .eq("user_id", userId)
        .eq("is_primary", true)
        .maybeSingle(),
      admin.from("job_source_configs").select("*").eq("enabled", true),
    ]);

    const preferences = (prefsRow || {}) as Partial<JobPreferences>;
    const resume = (resumeRow?.structured_resume || null) as StructuredResume | null;

    const keywords = Array.from(
      new Set([
        ...(preferences.job_titles || []),
        ...(preferences.skills || []).slice(0, 5),
        ...(resume?.skills || []).slice(0, 4),
        ...(preferences.job_categories || []).slice(0, 3),
      ])
    ).filter(Boolean);

    if (keywords.length === 0) keywords.push("software", "developer");

    const query: DiscoverySearchQuery = {
      keywords,
      dreamCompanies: preferences.dream_companies || [],
      locations: (preferences.preferred_locations || [])
        .map((l) => l.city || l.country)
        .filter(Boolean),
      remoteOnly: preferences.remote_preference === "remote",
      limit: 25,
    };

    const enabledKeys = (sourceConfigs || []).map((s) => s.source_key);
    const activeAdapters = enabledKeys
      .map((k) => ADAPTER_REGISTRY[k])
      .filter((a): a is JobSourceAdapter => Boolean(a));

    const results = await Promise.all(activeAdapters.map((a) => a.search(query)));

    const sourceErrors: Record<string, string> = {};
    const rawDiscovered: DiscoveredJobInput[] = [];
    const sourcesQueried: string[] = [];

    for (const r of results) {
      sourcesQueried.push(r.source);
      if (r.error) {
        sourceErrors[r.source] = r.error;
        await admin
          .from("job_source_configs")
          .update({ last_error: r.error, last_sync_at: new Date().toISOString() })
          .eq("source_key", r.source);
      } else {
        await admin
          .from("job_source_configs")
          .update({ last_error: null, last_sync_at: new Date().toISOString() })
          .eq("source_key", r.source);
      }
      rawDiscovered.push(...r.jobs);
    }

    // Deduplicate by normalized URL and (source, source_job_id)
    const seenUrls = new Set<string>();
    const deduped: Array<DiscoveredJobInput & { normalized_url: string }> = [];

    for (const item of rawDiscovered) {
      if (!item.application_url || !item.title || !item.company) continue;
      if (
        preferences.search_only_dream_companies &&
        (preferences.dream_companies?.length || 0) > 0
      ) {
        const isDream = (preferences.dream_companies || []).some((d) =>
          item.company.toLowerCase().includes(d.toLowerCase())
        );
        if (!isDream) continue;
      }

      const norm = normalizeUrl(item.application_url);
      if (seenUrls.has(norm)) continue;
      seenUrls.add(norm);
      deduped.push({ ...item, normalized_url: norm });
    }

    let upsertedJobs: JobRecord[] = [];
    if (deduped.length > 0) {
      const payload = deduped.map((j) => ({
        source: j.source,
        source_job_id: j.source_job_id,
        normalized_url: j.normalized_url,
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
        last_verified_at: new Date().toISOString(),
        status: "active",
        raw_metadata: j.raw_metadata || {},
      }));

      const { data: saved } = await admin
        .from("jobs")
        .upsert(payload, { onConflict: "normalized_url" })
        .select("*");

      upsertedJobs = (saved || []) as JobRecord[];
    }

    // Score & persist job_matches
    let dreamMatchesCount = 0;
    const matchRows = upsertedJobs.map((job) => {
      const computed = scoreJobMatch({ job, resume, preferences });
      if (computed.is_dream_company) dreamMatchesCount++;
      return {
        user_id: userId,
        job_id: job.id,
        ...computed,
      };
    });

    if (matchRows.length > 0) {
      await admin
        .from("job_matches")
        .upsert(matchRows, { onConflict: "user_id,job_id" });
    }

    await admin
      .from("job_preferences")
      .update({ last_run_at: new Date().toISOString() })
      .eq("user_id", userId);

    if (taskId) {
      await admin
        .from("ai_tasks")
        .update({
          status: "completed",
          completed_at: new Date().toISOString(),
          result_data: {
            discoveredCount: upsertedJobs.length,
            matchedCount: matchRows.length,
            dreamMatchesCount,
            sourcesQueried,
            sourceErrors,
          },
        })
        .eq("id", taskId);
    }

    return {
      discoveredCount: upsertedJobs.length,
      matchedCount: matchRows.length,
      dreamMatchesCount,
      sourcesQueried,
      sourceErrors,
      taskId,
    };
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
