import { stripHtml } from "@/lib/utils";
import type { AdapterResult, DiscoveredJobInput, DiscoverySearchQuery, JobSourceAdapter } from "./types";

const DEFAULT_LEVER_BOARDS = ["netflix", "palantir", "spotify"];

interface LeverPosting {
  id: string;
  text: string;
  hostedUrl: string;
  createdAt?: number;
  descriptionPlain?: string;
  categories?: {
    location?: string;
    commitment?: string;
    team?: string;
  };
}

export const leverAdapter: JobSourceAdapter = {
  sourceKey: "lever",
  displayName: "Lever Employer Career Boards",

  async search(query: DiscoverySearchQuery): Promise<AdapterResult> {
    const slugs = new Set<string>();
    for (const c of query.dreamCompanies) {
      const slug = c.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
      if (slug) slugs.add(slug);
    }
    // Always include general boards alongside dream companies
    for (const board of DEFAULT_LEVER_BOARDS) {
      slugs.add(board);
    }

    const jobs: DiscoveredJobInput[] = [];
    const kws = query.keywords.map((k) => k.toLowerCase()).filter(Boolean);

    for (const slug of Array.from(slugs).slice(0, 5)) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch(
          `https://api.lever.co/v0/postings/${encodeURIComponent(slug)}?mode=json`,
          { signal: controller.signal }
        );
        if (!res.ok) continue;
        const postings = (await res.json()) as LeverPosting[];
        if (!Array.isArray(postings)) continue;

        const matched = postings.filter((p) => {
          if (kws.length === 0) return true;
          const hay = `${p.text} ${p.categories?.team || ""} ${p.categories?.location || ""}`.toLowerCase();
          return kws.some((kw) => hay.includes(kw));
        });

        for (const p of (matched.length > 0 ? matched : postings).slice(0, 8)) {
          const loc = p.categories?.location || "Unspecified";
          jobs.push({
            source: "lever",
            source_job_id: `${slug}-${p.id}`,
            title: p.text,
            company: slug.charAt(0).toUpperCase() + slug.slice(1),
            description: stripHtml(p.descriptionPlain || "").slice(0, 6000),
            location: loc,
            is_remote: loc.toLowerCase().includes("remote"),
            job_type: p.categories?.commitment || "Full-time",
            application_url: p.hostedUrl,
            application_method: "browser_extension",
            posted_at: p.createdAt ? new Date(p.createdAt).toISOString() : null,
            raw_metadata: { leverSlug: slug },
          });
        }
      } catch {
        // Ignore non-Lever slugs
      } finally {
        clearTimeout(timer);
      }
    }

    return { source: "lever", jobs: jobs.slice(0, query.limit) };
  },
};
