import { stripHtml } from "@/lib/utils";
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
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch("https://www.themuse.com/api/public/jobs?page=1", {
        signal: controller.signal,
        headers: { "User-Agent": "BENZWELL-AI-JobHunter/1.0" },
      });
      if (!res.ok) {
        return { source: "themuse", jobs: [], error: `The Muse HTTP ${res.status}` };
      }
      const json = (await res.json()) as { results?: MuseJob[] };
      const kws = query.keywords.map((k) => k.toLowerCase()).filter(Boolean);
      const filtered = (json.results || []).filter((j) => {
        if (!j.refs?.landing_page) return false;
        if (kws.length === 0) return true;
        const hay = `${j.name} ${j.company?.name || ""} ${(j.categories || []).map((c) => c.name).join(" ")}`.toLowerCase();
        return kws.some((kw) => hay.includes(kw));
      });
      const list = (filtered.length > 0 ? filtered : json.results || []).slice(0, query.limit);

      const jobs: DiscoveredJobInput[] = list
        .filter((j) => j.refs?.landing_page)
        .map((j) => {
          const loc = j.locations?.map((l) => l.name).join(", ") || "Flexible";
          return {
            source: "themuse",
            source_job_id: String(j.id),
            title: j.name,
            company: j.company?.name || "Unknown Company",
            description: stripHtml(j.contents || "").slice(0, 6000),
            requirements: (j.categories || []).map((c) => c.name),
            location: loc,
            is_remote: loc.toLowerCase().includes("remote") || loc.toLowerCase().includes("flexible"),
            job_type: "Full-time",
            experience: j.levels?.map((l) => l.name).join(", ") || null,
            application_url: j.refs!.landing_page!,
            application_method: "external_redirect",
            posted_at: j.publication_date ? new Date(j.publication_date).toISOString() : null,
          };
        });

      return { source: "themuse", jobs };
    } catch (err) {
      return {
        source: "themuse",
        jobs: [],
        error: err instanceof Error ? err.message : "The Muse fetch failed",
      };
    } finally {
      clearTimeout(timer);
    }
  },
};
