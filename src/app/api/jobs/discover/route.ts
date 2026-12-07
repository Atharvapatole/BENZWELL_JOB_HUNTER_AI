import crypto from "crypto";
import { NextResponse } from "next/server";
import { runJobDiscoveryForUser, validateUserReadinessForDiscovery } from "@/lib/jobs/discovery";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { ensureUserProfileExists } from "@/lib/supabase/profile";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const maxDuration = 60;

export async function GET(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await ensureUserProfileExists(user, supabase);
  const admin = getSupabaseAdminClient();
  const db = admin ?? supabase;

  const { searchParams } = new URL(request.url);
  const includeLow = searchParams.get("includeLow") === "true";
  const minScoreParam = searchParams.get("minScore");
  const minScore = minScoreParam !== null ? Number(minScoreParam) : includeLow ? 0 : 50;
  const dreamOnly = searchParams.get("dreamOnly") === "true";
  const remoteOnly = searchParams.get("remoteOnly") === "true";
  const search = (searchParams.get("q") || "").trim().toLowerCase();
  const sort = searchParams.get("sort") || "score";
  const taskIdParam = searchParams.get("taskId");

  const readiness = await validateUserReadinessForDiscovery(db, user.id);

  let query = db
    .from("job_matches")
    .select("*, job:jobs(*)")
    .eq("user_id", user.id)
    .gte("match_score", minScore);

  if (!includeLow) {
    query = query.eq("eligible", true);
  }
  if (dreamOnly) {
    query = query.eq("is_dream_company", true);
  }
  if (sort === "recent") {
    query = query.order("created_at", { ascending: false });
  } else {
    query = query.order("match_score", { ascending: false });
  }

  let { data: matches, error } = await query.limit(120);

  // Graceful fallback if migration 006 `eligible` column is not created yet
  if (error && error.message.includes("eligible")) {
    let fallbackQuery = db
      .from("job_matches")
      .select("*, job:jobs(*)")
      .eq("user_id", user.id)
      .gte("match_score", minScore);
    if (dreamOnly) fallbackQuery = fallbackQuery.eq("is_dream_company", true);
    if (sort === "recent") fallbackQuery = fallbackQuery.order("created_at", { ascending: false });
    else fallbackQuery = fallbackQuery.order("match_score", { ascending: false });
    const fb = await fallbackQuery.limit(120);
    matches = fb.data;
    error = fb.error;
  }

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const { data: apps } = await db
    .from("applications")
    .select("job_id, application_status, id")
    .eq("user_id", user.id);

  const appMap = new Map((apps || []).map((a) => [a.job_id, a]));

  let filtered = (matches || []).filter((m) => Boolean(m.job));

  if (remoteOnly) {
    filtered = filtered.filter((m) => m.job?.is_remote);
  }

  if (search) {
    filtered = filtered.filter((m) => {
      const hay = `${m.job?.title} ${m.job?.company} ${m.job?.location}`.toLowerCase();
      return hay.includes(search);
    });
  }

  if (sort === "salary") {
    filtered.sort((a, b) => (b.job?.salary_max || 0) - (a.job?.salary_max || 0));
  }

  const enriched = filtered.map((m) => ({
    ...m,
    application: appMap.get(m.job_id) || null,
  }));

  // Load latest or requested discovery task progress safely
  let currentTask = null;
  if (taskIdParam) {
    const { data } = await db
      .from("job_discovery_tasks")
      .select("*")
      .eq("id", taskIdParam)
      .eq("user_id", user.id)
      .maybeSingle();
    currentTask = data;
  } else {
    const { data } = await db
      .from("job_discovery_tasks")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1);
    currentTask = data?.[0] || null;
  }

  return NextResponse.json({
    matches: enriched,
    readiness: {
      ready: readiness.ready,
      code: readiness.code || null,
      message: readiness.message || null,
    },
    currentTask,
  });
}

export async function POST() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await ensureUserProfileExists(user, supabase);
  const admin = getSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "SUPABASE_SERVICE_ROLE_KEY is required for job discovery." },
      { status: 503 }
    );
  }

  const readiness = await validateUserReadinessForDiscovery(admin, user.id);
  if (!readiness.ready) {
    return NextResponse.json(
      { error: readiness.message, code: readiness.code },
      { status: 400 }
    );
  }

  // Create trackable job_discovery_tasks record for real step progress
  let discoveryTaskId: string | null = null;
  const todayDate = new Date().toISOString().slice(0, 10);
  const { data: taskRow } = await admin
    .from("job_discovery_tasks")
    .insert({
      user_id: user.id,
      trigger_source: "manual",
      schedule_date: todayDate,
      idempotency_key: `manual:${user.id}:${crypto.randomUUID()}`,
      status: "processing",
      progress_step: "loading_profile",
      progress_message: "Loading uploaded resume and preferences...",
      progress_percent: 5,
      started_at: new Date().toISOString(),
    })
    .select("id")
    .maybeSingle();

  discoveryTaskId = taskRow?.id ?? null;

  try {
    const summary = await runJobDiscoveryForUser(user.id, {
      admin,
      discoveryTaskId,
    });

    if (discoveryTaskId) {
      await admin
        .from("job_discovery_tasks")
        .update({
          status: "completed",
          progress_step: "completed",
          progress_message: `Saved ${summary.relevantCount} qualifying matches out of ${summary.discoveredCount} listings.`,
          progress_percent: 100,
          completed_at: new Date().toISOString(),
          discovered_count: summary.discoveredCount,
          relevant_count: summary.relevantCount,
          excellent_count: summary.excellentCount,
          good_count: summary.goodCount,
          dream_count: summary.dreamMatchesCount,
          source_summary: {
            sourcesQueried: summary.sourcesQueried,
            sourceErrors: summary.sourceErrors,
          },
        })
        .eq("id", discoveryTaskId);
    }

    return NextResponse.json({ success: true, summary, taskId: discoveryTaskId });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Job discovery failed";
    if (discoveryTaskId) {
      await admin
        .from("job_discovery_tasks")
        .update({
          status: "failed",
          progress_step: "failed",
          progress_message: msg,
          error_message: msg,
          completed_at: new Date().toISOString(),
        })
        .eq("id", discoveryTaskId);
    }
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
