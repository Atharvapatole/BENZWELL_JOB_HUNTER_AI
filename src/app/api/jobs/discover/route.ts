import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureUserProfileExists } from "@/lib/supabase/profile";
import { runJobDiscoveryForUser } from "@/lib/jobs/discovery";

export async function GET(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const minScore = Number(searchParams.get("minScore") || 0);
  const dreamOnly = searchParams.get("dreamOnly") === "true";
  const remoteOnly = searchParams.get("remoteOnly") === "true";
  const search = (searchParams.get("q") || "").trim().toLowerCase();
  const sort = searchParams.get("sort") || "score";

  let query = supabase
    .from("job_matches")
    .select("*, job:jobs(*)")
    .eq("user_id", user.id)
    .gte("match_score", minScore);

  if (dreamOnly) {
    query = query.eq("is_dream_company", true);
  }

  if (sort === "recent") {
    query = query.order("created_at", { ascending: false });
  } else {
    query = query.order("match_score", { ascending: false });
  }

  const { data: matches, error } = await query.limit(100);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const { data: apps } = await supabase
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

  return NextResponse.json({ matches: enriched });
}

export async function POST() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await ensureUserProfileExists(user, supabase);

  try {
    const summary = await runJobDiscoveryForUser(user.id);
    return NextResponse.json({ success: true, summary });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Job discovery failed" },
      { status: 500 }
    );
  }
}
