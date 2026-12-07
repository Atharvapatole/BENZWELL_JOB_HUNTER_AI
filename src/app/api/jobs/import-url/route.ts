import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { normalizeUrl, stripHtml } from "@/lib/utils";
import { scoreJobMatch } from "@/lib/jobs/matcher";
import type { JobPreferences, JobRecord, StructuredResume } from "@/types/database";

const importSchema = z.object({
  url: z.string().url("Please enter a valid job URL"),
  company: z.string().optional(),
  title: z.string().optional(),
});

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const parsed = importSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid URL" },
      { status: 400 }
    );
  }

  const admin = getSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY required" }, { status: 503 });
  }

  const targetUrl = parsed.data.url;
  const normalized = normalizeUrl(targetUrl);

  let pageTitle = parsed.data.title || "Imported Opportunity";
  const companyName = parsed.data.company || new URL(targetUrl).hostname.replace(/^www\./, "");
  let description = "";

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(targetUrl, {
      signal: controller.signal,
      headers: { "User-Agent": "BENZWELL-AI-UserImport/1.0" },
    });
    if (res.ok) {
      const html = await res.text();
      const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
      if (titleMatch?.[1] && !parsed.data.title) {
        pageTitle = stripHtml(titleMatch[1]).slice(0, 160);
      }
      description = stripHtml(html).slice(0, 5000);
    } else {
      description = `Imported job URL (${res.status}). Open original listing to view full details.`;
    }
  } catch {
    description = "Imported job URL. Open original listing to view full details.";
  } finally {
    clearTimeout(timer);
  }

  const { data: job, error: jobErr } = await admin
    .from("jobs")
    .upsert(
      {
        source: "user_url",
        source_job_id: normalized.slice(0, 200),
        normalized_url: normalized,
        title: pageTitle,
        company: companyName,
        description,
        location: "See listing",
        is_remote: description.toLowerCase().includes("remote"),
        job_type: "Full-time",
        application_url: targetUrl,
        application_method: "external_redirect",
        status: "active",
      },
      { onConflict: "normalized_url" }
    )
    .select("*")
    .single();

  if (jobErr || !job) {
    return NextResponse.json({ error: jobErr?.message || "Failed to import URL" }, { status: 500 });
  }

  const [{ data: prefs }, { data: resume }] = await Promise.all([
    admin.from("job_preferences").select("*").eq("user_id", user.id).single(),
    admin.from("resumes").select("*").eq("user_id", user.id).eq("is_primary", true).maybeSingle(),
  ]);

  const match = scoreJobMatch({
    job: job as JobRecord,
    resume: (resume?.structured_resume || null) as StructuredResume | null,
    preferences: (prefs || {}) as Partial<JobPreferences>,
  });

  const { error: matchUpsertErr } = await admin
    .from("job_matches")
    .upsert({ user_id: user.id, job_id: job.id, ...match }, { onConflict: "user_id,job_id" });

  if (matchUpsertErr && matchUpsertErr.message.includes("column")) {
    await admin.from("job_matches").upsert(
      {
        user_id: user.id,
        job_id: job.id,
        match_score: match.match_score,
        skills_score: match.skills_score,
        experience_score: match.experience_score,
        education_score: match.education_score,
        location_score: match.location_score,
        salary_score: match.salary_score,
        is_dream_company: match.is_dream_company,
        matched_skills: match.matched_skills,
        missing_skills: match.missing_skills,
        match_explanation: match.match_explanation,
      },
      { onConflict: "user_id,job_id" }
    );
  }

  return NextResponse.json({ success: true, job, match });
}
