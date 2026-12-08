import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { callAiJson } from "@/lib/ai/router";
import { stripHtml } from "@/lib/utils";
import type {
  CompanyIntelligence,
  CompanyIntelligenceSource,
} from "@/types/database";

const CompanyStructureSchema = z.object({
  industry: z.string().default("Not specified in verified sources"),
  business_model: z.string().default("Not specified in verified sources"),
  products_services: z.array(z.string()).default([]),
  mission_values: z.string().default("Not publicly verified"),
  recent_developments: z.array(z.string()).default([]),
  role_summary: z.string().default(""),
  possible_interview_topics: z.array(z.string()).default([]),
  role_specific_focus_areas: z.array(z.string()).default([]),
});

export function normalizeCompanyKey(companyName: string): string {
  return companyName
    .toLowerCase()
    .replace(/\b(inc|llc|ltd|corp|corporation|pvt|limited|gmbh|co)\b\.?/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

async function fetchWikipediaCompanySummary(companyName: string): Promise<{
  extract: string;
  description: string;
  url: string;
  title: string;
} | null> {
  const cleanTitle = companyName.trim().replace(/\s+/g, "_");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(cleanTitle)}`,
      {
        signal: controller.signal,
        headers: { "User-Agent": "BENZWELL-AI-InterviewCoach/1.0" },
      }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      type?: string;
      title?: string;
      description?: string;
      extract?: string;
      content_urls?: { desktop?: { page?: string } };
    };
    if (!json.extract || json.type === "disambiguation") return null;
    return {
      title: json.title || companyName,
      description: json.description || "",
      extract: json.extract.slice(0, 1800),
      url: json.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(cleanTitle)}`,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchPublicWebsiteSnippet(websiteUrl?: string | null): Promise<{
  title: string;
  snippet: string;
  url: string;
} | null> {
  if (!websiteUrl || !websiteUrl.startsWith("http")) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(websiteUrl, {
      signal: controller.signal,
      headers: { "User-Agent": "BENZWELL-AI-InterviewCoach/1.0" },
    });
    if (!res.ok) return null;
    const html = await res.text();
    // Respect anti-bot / challenge pages without attempting bypass
    if (/captcha|verify you are human|cloudflare|access denied/i.test(html.slice(0, 2500))) {
      return null;
    }
    const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    const descMatch = html.match(
      /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i
    );
    const cleanText = stripHtml(descMatch?.[1] || html.slice(0, 3000)).slice(0, 800);
    if (!cleanText) return null;
    return {
      title: titleMatch?.[1]?.trim() || new URL(websiteUrl).hostname,
      snippet: cleanText,
      url: websiteUrl,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Researches legitimate public company facts, caches reusable company overviews for 7 days,
 * and strictly separates verified public sources from AI preparation suggestions.
 */
export async function researchCompanyIntelligence(params: {
  admin?: SupabaseClient | null;
  userId?: string | null;
  companyName: string;
  companyWebsite?: string | null;
  jobTitle: string;
  jobDescription?: string;
  requiredSkills?: string[];
}): Promise<CompanyIntelligence> {
  const companyName = params.companyName.trim() || "Target Company";
  const companyKey = normalizeCompanyKey(companyName) || "company";
  const nowIso = new Date().toISOString();

  // 1. Check reusable non-personal company cache first
  let cachedOverview: {
    industry: string | null;
    business_model: string | null;
    products_services: string[];
    mission_values: string | null;
    recent_developments: string[];
    verified_sources: CompanyIntelligenceSource[];
    research_status: "verified" | "partial" | "limited";
    limitation_note: string | null;
    retrieved_at: string;
    overviewText?: string;
  } | null = null;

  if (params.admin) {
    try {
      const { data: cached } = await params.admin
        .from("company_research_cache")
        .select("*")
        .eq("company_key", companyKey)
        .gt("expires_at", nowIso)
        .maybeSingle();

      if (cached) {
        cachedOverview = {
          industry: cached.industry,
          business_model: cached.business_model,
          products_services: (cached.products_services as string[]) || [],
          mission_values: cached.mission_values,
          recent_developments: (cached.recent_developments as string[]) || [],
          verified_sources: (cached.verified_sources as CompanyIntelligenceSource[]) || [],
          research_status: cached.research_status,
          limitation_note: cached.limitation_note,
          retrieved_at: cached.retrieved_at,
        };
      }
    } catch {
      // Proceed cleanly without cache
    }
  }

  let sources: CompanyIntelligenceSource[] = cachedOverview?.verified_sources || [];
  let publicOverview = cachedOverview?.mission_values
    ? ""
    : "";
  let researchStatus: "verified" | "partial" | "limited" =
    cachedOverview?.research_status || "limited";
  let limitationNote: string | null = cachedOverview?.limitation_note || null;

  let wikiSummary: Awaited<ReturnType<typeof fetchWikipediaCompanySummary>> = null;
  let siteSnippet: Awaited<ReturnType<typeof fetchPublicWebsiteSnippet>> = null;

  if (!cachedOverview) {
    [wikiSummary, siteSnippet] = await Promise.all([
      fetchWikipediaCompanySummary(companyName),
      fetchPublicWebsiteSnippet(params.companyWebsite),
    ]);

    sources = [];
    if (wikiSummary) {
      sources.push({
        title: `Wikipedia: ${wikiSummary.title}`,
        url: wikiSummary.url,
        retrieved_at: nowIso,
      });
    }
    if (siteSnippet) {
      sources.push({
        title: siteSnippet.title,
        url: siteSnippet.url,
        retrieved_at: nowIso,
      });
    }

    if (wikiSummary && siteSnippet) {
      researchStatus = "verified";
      publicOverview = wikiSummary.extract;
    } else if (wikiSummary || siteSnippet) {
      researchStatus = "partial";
      publicOverview = wikiSummary?.extract || siteSnippet?.snippet || "";
      limitationNote =
        "Partial public profile found; verified details come strictly from cited sources while unavailable corporate metrics are omitted.";
    } else {
      researchStatus = "limited";
      publicOverview =
        `No verified public encyclopedic or accessible corporate overview was available for ${companyName}.`;
      limitationNote =
        "Verified external company intelligence is unavailable for this employer right now. Interview focus topics below are derived strictly from the job posting description without inventing company facts.";
    }
  } else {
    publicOverview =
      cachedOverview.verified_sources.length > 0
        ? `${companyName} (${cachedOverview.industry || "Industry verified in cached public sources"})`
        : `No verified public external profile was available for ${companyName}.`;
  }

  const skillsList = (params.requiredSkills || []).filter(Boolean).slice(0, 10);
  const descClean = (params.jobDescription || "").trim().slice(0, 3000);

  // Deterministic defaults grounded strictly in observed inputs
  let structured = {
    industry: cachedOverview?.industry || (wikiSummary?.description || "Not publicly verified"),
    business_model: cachedOverview?.business_model || "Not publicly verified",
    products_services: cachedOverview?.products_services || [],
    mission_values: cachedOverview?.mission_values || "Not publicly verified",
    recent_developments: cachedOverview?.recent_developments || [],
    role_summary: descClean
      ? `${params.jobTitle} at ${companyName}${skillsList.length ? ` emphasizing ${skillsList.slice(0, 5).join(", ")}` : ""}.`
      : `Role preparation for ${params.jobTitle} at ${companyName}.`,
    possible_interview_topics:
      skillsList.length > 0
        ? [
            ...skillsList.slice(0, 5).map((s) => `${s} fundamentals and applied experience`),
            `Role expectations for ${params.jobTitle}`,
            "Behavioral problem-solving & past project walkthroughs",
          ]
        : [
            `Core responsibilities of ${params.jobTitle}`,
            "Structured behavioral & situational examples (STAR)",
            `Questions to ask ${companyName} interviewers`,
          ],
    role_specific_focus_areas:
      skillsList.length > 0
        ? skillsList.slice(0, 6)
        : [`${params.jobTitle} domain fundamentals`, "Communication & Collaboration"],
  };

  // Enhance structuring cleanly via AI router if public context or job description exists
  const aiRes = await callAiJson(
    {
      userId: params.userId,
      operation: "job_analysis_company_intel",
      temperature: 0.2,
      maxTokens: 1400,
      systemPrompt: `You extract company intelligence and interview focus topics strictly from provided facts.
CRITICAL RULES:
1. NEVER invent financials, revenue, employee headcount, confidential roadmaps, or secret interview steps.
2. For industry, business_model, products_services, mission_values, and recent_developments, use ONLY facts supported by VERIFIED_PUBLIC_TEXT. If unsupported, write "Not publicly verified" or empty array [].
3. Use JOB_TITLE and JOB_DESCRIPTION only to suggest honest interview topics and focus areas.`,
      userPrompt: `COMPANY: ${companyName}
VERIFIED_PUBLIC_TEXT:
${[wikiSummary?.extract, siteSnippet?.snippet].filter(Boolean).join("\n\n") || "NONE AVAILABLE"}

JOB_TITLE: ${params.jobTitle}
REQUIRED_SKILLS: ${skillsList.join(", ") || "Unspecified"}
JOB_DESCRIPTION: ${descClean || "No extended job description provided"}`,
    },
    CompanyStructureSchema
  );

  if (aiRes.ok && aiRes.data) {
    structured = {
      industry:
        sources.length > 0 && aiRes.data.industry
          ? aiRes.data.industry
          : "Not publicly verified",
      business_model:
        sources.length > 0 && aiRes.data.business_model
          ? aiRes.data.business_model
          : "Not publicly verified",
      products_services: sources.length > 0 ? aiRes.data.products_services.slice(0, 8) : [],
      mission_values:
        sources.length > 0 && aiRes.data.mission_values
          ? aiRes.data.mission_values
          : "Not publicly verified",
      recent_developments:
        sources.length > 0 ? aiRes.data.recent_developments.slice(0, 4) : [],
      role_summary: aiRes.data.role_summary || structured.role_summary,
      possible_interview_topics:
        aiRes.data.possible_interview_topics.length > 0
          ? aiRes.data.possible_interview_topics.slice(0, 8)
          : structured.possible_interview_topics,
      role_specific_focus_areas:
        aiRes.data.role_specific_focus_areas.length > 0
          ? aiRes.data.role_specific_focus_areas.slice(0, 8)
          : structured.role_specific_focus_areas,
    };
  }

  // Persist non-personal public cache cleanly when newly fetched
  if (!cachedOverview && params.admin) {
    await params.admin
      .from("company_research_cache")
      .upsert(
        {
          company_key: companyKey,
          company_name: companyName,
          industry: structured.industry,
          business_model: structured.business_model,
          products_services: structured.products_services,
          mission_values: structured.mission_values,
          recent_developments: structured.recent_developments,
          verified_sources: sources,
          research_status: researchStatus,
          limitation_note: limitationNote,
          retrieved_at: nowIso,
          expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
        },
        { onConflict: "company_key" }
      )
      .then(
        () => undefined,
        () => undefined
      );
  }

  return {
    company_name: companyName,
    research_status: researchStatus,
    limitation_note: limitationNote,
    verified_facts: {
      overview: publicOverview,
      industry: structured.industry,
      business_model: structured.business_model,
      products_services: structured.products_services,
      mission_values: structured.mission_values,
      recent_developments: structured.recent_developments,
    },
    ai_preparation_suggestions: {
      role_summary: structured.role_summary,
      possible_interview_topics: structured.possible_interview_topics,
      role_specific_focus_areas: structured.role_specific_focus_areas,
    },
    sources,
    retrieved_at: cachedOverview?.retrieved_at || nowIso,
  };
}
