import { NextResponse } from "next/server";
import { z } from "zod";
import { computeNextRunAtUtc, syncUserJobSchedule } from "@/lib/scheduler/runner";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient, writeAuditLog } from "@/lib/supabase/admin";
import { ensureUserProfileExists } from "@/lib/supabase/profile";

const onboardingSchema = z.object({
  job_categories: z.array(z.string()).default([]),
  job_titles: z.array(z.string()).default([]),
  skills: z.array(z.string()).default([]),
  dream_companies: z.array(z.string()).default([]),
  priority_companies: z.array(z.string()).default([]),
  search_only_dream_companies: z.boolean().default(false),
  excluded_companies: z.array(z.string()).default([]),
  excluded_categories: z.array(z.string()).default([]),
  preferred_locations: z
    .array(
      z.object({
        country: z.string().default(""),
        state: z.string().optional().default(""),
        city: z.string().optional().default(""),
      })
    )
    .default([]),
  remote_preference: z
    .enum(["any", "remote", "hybrid", "onsite", "international"])
    .default("any"),
  experience_level: z.string().default("Mid-Level"),
  minimum_salary: z.number().nullable().optional(),
  maximum_salary: z.number().nullable().optional(),
  currency: z.string().default("USD"),
  salary_negotiable: z.boolean().default(true),
  employment_types: z.array(z.string()).default(["Full-time"]),
  notice_period: z.string().default("Immediate"),
  custom_prompt: z.string().default(""),
  daily_application_limit: z.number().int().min(1).max(50).default(10),
  min_match_score: z.number().int().min(0).max(100).default(65),
  auto_search_enabled: z.boolean().default(true),
  auto_prepare_enabled: z.boolean().default(true),
  auto_apply_enabled: z.boolean().default(false),
  agent_active: z.boolean().default(true),
  preferred_timezone: z.string().default("Asia/Kolkata"),
  search_schedule_time: z.string().default("08:00"),
  complete_onboarding: z.boolean().optional().default(true),
});

export async function GET() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await ensureUserProfileExists(user, supabase);

  const [{ data: profile }, { data: preferences }, { data: resumes }] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", user.id).single(),
    supabase.from("job_preferences").select("*").eq("user_id", user.id).single(),
    supabase
      .from("resumes")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false }),
  ]);

  let signedResumeUrl: string | null = null;
  if (resumes?.[0]?.original_file_path) {
    const { data: signed } = await supabase.storage
      .from("resumes")
      .createSignedUrl(resumes[0].original_file_path, 900);
    signedResumeUrl = signed?.signedUrl ?? null;
  }

  return NextResponse.json({
    profile,
    preferences,
    resume: resumes?.[0] ? { ...resumes[0], signedUrl: signedResumeUrl } : null,
  });
}

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await ensureUserProfileExists(user, supabase);

  const body = await request.json();
  const parsed = onboardingSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid preferences" },
      { status: 400 }
    );
  }

  const { complete_onboarding, ...prefsData } = parsed.data;
  const computedNextRun =
    prefsData.agent_active && prefsData.auto_search_enabled
      ? computeNextRunAtUtc(prefsData.search_schedule_time, prefsData.preferred_timezone)
      : null;

  const { data: savedPrefs, error: prefErr } = await supabase
    .from("job_preferences")
    .upsert(
      {
        user_id: user.id,
        ...prefsData,
        next_run_at: computedNextRun,
      },
      { onConflict: "user_id" }
    )
    .select("*")
    .single();

  if (prefErr) {
    return NextResponse.json({ error: prefErr.message }, { status: 400 });
  }

  const dbForSync = getSupabaseAdminClient() ?? supabase;
  await syncUserJobSchedule(dbForSync, user.id, prefsData).catch(() => undefined);

  if (complete_onboarding) {
    await supabase
      .from("profiles")
      .update({ onboarding_completed: true })
      .eq("id", user.id);
  }

  await writeAuditLog({
    userId: user.id,
    action: "preferences.updated",
    resourceType: "job_preferences",
    resourceId: savedPrefs?.id,
    metadata: {
      agentActive: prefsData.agent_active,
      autoApplyEnabled: prefsData.auto_apply_enabled,
      dreamCompaniesCount: prefsData.dream_companies.length,
    },
  });

  return NextResponse.json({ success: true, preferences: savedPrefs });
}
