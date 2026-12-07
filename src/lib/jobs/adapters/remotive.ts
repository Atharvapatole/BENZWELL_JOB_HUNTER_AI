import { stripHtml } from "@/lib/utils";
import type { AdapterResult, DiscoveredJobInput, DiscoverySearchQuery, JobSourceAdapter } from "./types";

interface RemotiveJob {
  id: number;
  url: string;
  title: string;
  company_name: string;
  company_logo?: string;
  category?: string;
  tags?: string[];
  job_type?: string;
  publication_date?: string;
  candidate_required_location?: string;
  salary?: string;
  description?: string;
}

export const remotiveAdapter: JobSourceAdapter = {
  sourceKey: "remotive",
  displayName: "Remotive Official Public API",

  async search(query: DiscoverySearchQuery): Promise<AdapterResult> {
    const terms = Array.from(new Set(query.keywords.map((k) => k.trim()).filter(Boolean))).slice(0, 2);
    if (terms.length === 0) {
      return { source: "remotive", jobs: [] };
    }

    const seenIds = new Set<number>();
    const collected: DiscoveredJobInput[] = [];
    let lastErr: string | undefined;

    for (const termRaw of terms) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      try {
        const term = encodeURIComponent(termRaw);
        const url = `https://remotive.com/api/remote-jobs?search=${term}&limit=${Math.min(query.limit, 25)}`;
        const res = await fetch(url, {
          signal: controller.signal,
          headers: { "User-Agent": "BENZWELL-AI-JobHunter/1.0" },
        });
        if (!res.ok) {
          lastErr = `Remotive HTTP ${res.status}`;
          continue;
        }
        const json = (await res.json()) as { jobs?: RemotiveJob[] };
        for (const j of json.jobs || []) {
          if (seenIds.has(j.id)) continue;
          seenIds.add(j.id);
          collected.push({
            source: "remotive",
            source_job_id: String(j.id),
            title: j.title,
            company: j.company_name,
            company_logo: j.company_logo || null,
            description: stripHtml(j.description || "").slice(0, 6000),
            requirements: j.tags || [],
            location: j.candidate_required_location || "Remote",
            is_remote: true,
            salary: j.salary || null,
            job_type: j.job_type ? j.job_type.replace(/_/g, "-") : "Full-time",
            application_url: j.url,
            application_method: "external_redirect",
            posted_at: j.publication_date ? new Date(j.publication_date).toISOString() : null,
            raw_metadata: { category: j.category, tags: j.tags },
          });
        }
      } catch (err) {
        lastErr = err instanceof Error ? err.message : "Remotive fetch failed";
      } finally {
        clearTimeout(timer);
      }
    }

    return {
      source: "remotive",
      jobs: collected.slice(0, query.limit),
      error: collected.length === 0 ? lastErr : undefined,
    };
  },
};
