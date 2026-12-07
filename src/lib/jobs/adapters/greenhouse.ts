import { stripHtml } from "@/lib/utils";
import { containsTermBoundary } from "../extractor";
import type { AdapterResult, DiscoveredJobInput, DiscoverySearchQuery, JobSourceAdapter } from "./types";

const KNOWN_GREENHOUSE_SLUGS: Record<string, string> = {
  stripe: "stripe",
  cloudflare: "cloudflare",
  databricks: "databricks",
  figma: "figma",
  discord: "discord",
  airbnb: "airbnb",
  notion: "notion",
  anthropic: "anthropic",
  robinhood: "robinhood",
  coinbase: "coinbase",
  dropbox: "dropbox",
  gitlab: "gitlab",
  vercel: "vercel",
  twilio: "twilio",
  reddit: "reddit",
  pinterest: "pinterest",
  scaleai: "scaleai",
  canva: "canva",
};

const DEFAULT_GREENHOUSE_BOARDS = ["stripe", "cloudflare", "databricks", "figma", "gitlab"];

interface GreenhouseJob {
  id: number;
  title: string;
  absolute_url: string;
  location?: { name: string };
  updated_at?: string;
  content?: string;
}

export const greenhouseAdapter: JobSourceAdapter = {
  sourceKey: "greenhouse",
  displayName: "Greenhouse Employer Career Boards",

  async search(query: DiscoverySearchQuery): Promise<AdapterResult> {
    const kws = query.keywords.map((k) => k.trim().toLowerCase()).filter((k) => k.length >= 2);
    if (kws.length === 0) {
      return { source: "greenhouse", jobs: [] };
    }

    const slugs = new Set<string>();
    for (const c of query.dreamCompanies) {
      const normalized = c.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
      if (!normalized) continue;
      slugs.add(KNOWN_GREENHOUSE_SLUGS[normalized] || normalized);
    }
    // Always include active general boards so dream companies never restrict discovery
    for (const board of DEFAULT_GREENHOUSE_BOARDS) {
      slugs.add(board);
    }

    const jobs: DiscoveredJobInput[] = [];

    for (const slug of Array.from(slugs).slice(0, 7)) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch(
          `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs?content=true`,
          { signal: controller.signal }
        );
        if (!res.ok) continue;
        const json = (await res.json()) as { jobs?: GreenhouseJob[] };

        const matched = (json.jobs || []).filter((j) => {
          const loc = j.location?.name || "";
          if (query.remoteOnly && !loc.toLowerCase().includes("remote")) return false;
          const descPreview = stripHtml(j.content || "").slice(0, 1400);
          const hay = `${j.title} ${loc} ${descPreview}`.toLowerCase();
          return kws.some((kw) => containsTermBoundary(hay, kw));
        });

        for (const j of matched.slice(0, 8)) {
          const loc = j.location?.name || "Unspecified";
          jobs.push({
            source: "greenhouse",
            source_job_id: `${slug}-${j.id}`,
            title: j.title,
            company: slug.charAt(0).toUpperCase() + slug.slice(1),
            description: stripHtml(j.content || "").slice(0, 6000),
            location: loc,
            is_remote: loc.toLowerCase().includes("remote"),
            job_type: "Full-time",
            application_url: j.absolute_url,
            application_method: "browser_extension",
            posted_at: j.updated_at ? new Date(j.updated_at).toISOString() : null,
            raw_metadata: { boardSlug: slug },
          });
        }
      } catch {
        // Ignore individual company board timeouts/non-Greenhouse slugs
      } finally {
        clearTimeout(timer);
      }
    }

    return { source: "greenhouse", jobs: jobs.slice(0, query.limit) };
  },
};
