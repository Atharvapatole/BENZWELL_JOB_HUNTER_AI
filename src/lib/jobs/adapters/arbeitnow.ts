import { stripHtml } from "@/lib/utils";
import { containsTermBoundary } from "../extractor";
import type { AdapterResult, DiscoveredJobInput, DiscoverySearchQuery, JobSourceAdapter } from "./types";

interface ArbeitnowJob {
  slug: string;
  company_name: string;
  title: string;
  description: string;
  remote: boolean;
  url: string;
  tags?: string[];
  job_types?: string[];
  location?: string;
  created_at?: number;
}

export const arbeitnowAdapter: JobSourceAdapter = {
  sourceKey: "arbeitnow",
  displayName: "Arbeitnow Job Board API",

  async search(query: DiscoverySearchQuery): Promise<AdapterResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch("https://www.arbeitnow.com/api/job-board-api", {
        signal: controller.signal,
        headers: { "User-Agent": "BENZWELL-AI-JobHunter/1.0" },
      });
      if (!res.ok) {
        return { source: "arbeitnow", jobs: [], error: `Arbeitnow HTTP ${res.status}` };
      }
      const json = (await res.json()) as { data?: ArbeitnowJob[] };
      const keywordsLower = query.keywords.map((k) => k.trim().toLowerCase()).filter((k) => k.length >= 2);
      if (keywordsLower.length === 0) {
        return { source: "arbeitnow", jobs: [] };
      }

      const filtered = (json.data || []).filter((j) => {
        if (query.remoteOnly && !j.remote) return false;
        const hay = `${j.title} ${j.company_name} ${(j.tags || []).join(" ")} ${stripHtml(j.description || "").slice(0, 1200)}`.toLowerCase();
        return keywordsLower.some((kw) => containsTermBoundary(hay, kw));
      });

      const jobs: DiscoveredJobInput[] = filtered.slice(0, query.limit).map((j) => ({
        source: "arbeitnow",
        source_job_id: j.slug,
        title: j.title,
        company: j.company_name,
        description: stripHtml(j.description || "").slice(0, 6000),
        requirements: j.tags || [],
        location: j.location || (j.remote ? "Remote" : "Unspecified"),
        is_remote: Boolean(j.remote),
        job_type: j.job_types?.[0] || "Full-time",
        application_url: j.url,
        application_method: "external_redirect",
        posted_at: j.created_at ? new Date(j.created_at * 1000).toISOString() : null,
        raw_metadata: { tags: j.tags },
      }));
      return { source: "arbeitnow", jobs };
    } catch (err) {
      return {
        source: "arbeitnow",
        jobs: [],
        error: err instanceof Error ? err.message : "Arbeitnow fetch failed",
      };
    } finally {
      clearTimeout(timer);
    }
  },
};
