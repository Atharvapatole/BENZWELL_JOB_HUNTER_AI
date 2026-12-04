import { getServerEnv } from "@/lib/env";
import { stripHtml } from "@/lib/utils";
import type { AdapterResult, DiscoveredJobInput, DiscoverySearchQuery, JobSourceAdapter } from "./types";

interface AdzunaJob {
  id: string;
  title: string;
  description: string;
  redirect_url: string;
  created?: string;
  salary_min?: number;
  salary_max?: number;
  contract_time?: string;
  company?: { display_name?: string };
  location?: { display_name?: string };
}

export const adzunaAdapter: JobSourceAdapter = {
  sourceKey: "adzuna",
  displayName: "Adzuna Jobs API",

  async search(query: DiscoverySearchQuery): Promise<AdapterResult> {
    const env = getServerEnv();
    if (!env.ADZUNA_APP_ID || !env.ADZUNA_APP_KEY) {
      return {
        source: "adzuna",
        jobs: [],
        error: "Adzuna requires ADZUNA_APP_ID and ADZUNA_APP_KEY.",
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const what = encodeURIComponent(query.keywords.slice(0, 2).join(" ") || "software developer");
      const country = "us";
      const url = `https://api.adzuna.com/v1/api/jobs/${country}/search/1?app_id=${encodeURIComponent(
        env.ADZUNA_APP_ID
      )}&app_key=${encodeURIComponent(env.ADZUNA_APP_KEY)}&results_per_page=${Math.min(
        query.limit,
        25
      )}&what=${what}`;

      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) {
        return { source: "adzuna", jobs: [], error: `Adzuna HTTP ${res.status}` };
      }
      const json = (await res.json()) as { results?: AdzunaJob[] };
      const jobs: DiscoveredJobInput[] = (json.results || []).map((j) => ({
        source: "adzuna",
        source_job_id: String(j.id),
        title: stripHtml(j.title),
        company: j.company?.display_name || "Unknown",
        description: stripHtml(j.description || "").slice(0, 6000),
        location: j.location?.display_name || "United States",
        country: "US",
        is_remote: j.location?.display_name?.toLowerCase().includes("remote") ?? false,
        salary_min: j.salary_min ?? null,
        salary_max: j.salary_max ?? null,
        salary: j.salary_min ? `$${Math.round(j.salary_min)} - $${Math.round(j.salary_max || j.salary_min)}` : null,
        job_type: j.contract_time === "part_time" ? "Part-time" : "Full-time",
        application_url: j.redirect_url,
        application_method: "external_redirect",
        posted_at: j.created ? new Date(j.created).toISOString() : null,
      }));
      return { source: "adzuna", jobs };
    } catch (err) {
      return {
        source: "adzuna",
        jobs: [],
        error: err instanceof Error ? err.message : "Adzuna fetch failed",
      };
    } finally {
      clearTimeout(timer);
    }
  },
};
