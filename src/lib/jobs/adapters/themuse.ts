import { stripHtml } from "@/lib/utils";
import { containsTermBoundary } from "../extractor";
import type { AdapterResult, DiscoveredJobInput, DiscoverySearchQuery, JobSourceAdapter } from "./types";

interface MuseJob {
  id: number;
  name: string;
  contents?: string;
  publication_date?: string;
  locations?: Array<{ name: string }>;
  levels?: Array<{ name: string }>;
  categories?: Array<{ name: string }>;
  company?: { name: string };
  refs?: { landing_page?: string };
}

export const theMuseAdapter: JobSourceAdapter = {
  sourceKey: "themuse",
  displayName: "The Muse Public Jobs API",

  async search(query: DiscoverySearchQuery): Promise<AdapterResult> {
    const kws = query.keywords.map((k) => k.trim().toLowerCase()).filter((k) => k.length >= 2);
    if (kws.length === 0) {
      return { source: "themuse", jobs: [] };
    }

    const jobs: DiscoveredJobInput[] = [];
    const seenIds = new Set<number>();
    let lastErr: string | undefined;

    for (const page of [1, 2]) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      try {
        const res = await fetch(`https://www.themuse.com/api/public/jobs?page=${page}`, {
          signal: controller.signal,
          headers: { "User-Agent": "BENZWELL-AI-JobHunter/1.0" },
        });
        if (!res.ok) {
          lastErr = `The Muse HTTP ${res.status}`;
          continue;
        }
        const json = (await res.json()) as { results?: MuseJob[] };
        for (const j of json.results || []) {
          if (!j.refs?.landing_page || seenIds.has(j.id)) continue;
          const descClean = stripHtml(j.contents || "").slice(0, 6000);
          const hay = `${j.name} ${j.company?.name || ""} ${(j.categories || []).map((c) => c.name).join(" ")} ${descClean.slice(0, 1200)}`.toLowerCase();
          if (!kws.some((kw) => containsTermBoundary(hay, kw))) continue;

          seenIds.add(j.id);
          const loc = j.locations?.map((l) => l.name).join(", ") || "Flexible";
          const isRemote = loc.toLowerCase().includes("remote") || loc.toLowerCase().includes("flexible");
          if (query.remoteOnly && !isRemote) continue;

          jobs.push({
            source: "themuse",
            source_job_id: String(j.id),
            title: j.name,
            company: j.company?.name || "Unknown Company",
            description: descClean,
            requirements: (j.categories || []).map((c) => c.name),
            location: loc,
            is_remote: isRemote,
            job_type: "Full-time",
            experience: j.levels?.map((l) => l.name).join(", ") || null,
            application_url: j.refs.landing_page,
            application_method: "external_redirect",
            posted_at: j.publication_date ? new Date(j.publication_date).toISOString() : null,
          });
        }
      } catch (err) {
        lastErr = err instanceof Error ? err.message : "The Muse fetch failed";
      } finally {
        clearTimeout(timer);
      }
    }

    return {
      source: "themuse",
      jobs: jobs.slice(0, query.limit),
      error: jobs.length === 0 ? lastErr : undefined,
    };
  },
};
