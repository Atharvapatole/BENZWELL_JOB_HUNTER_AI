import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureUserProfileExists } from "@/lib/supabase/profile";

export async function GET() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await ensureUserProfileExists(user, supabase);

  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const startIso = startOfDay.toISOString();

  const [
    { data: profile },
    { data: preferences },
    { data: resumes },
    { data: matches },
    { data: applications },
    { data: telegram },
    { data: tasks },
    { data: usage },
  ] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", user.id).single(),
    supabase.from("job_preferences").select("*").eq("user_id", user.id).single(),
    supabase.from("resumes").select("id, file_name, created_at, structured_resume, is_primary").eq("user_id", user.id).order("created_at", { ascending: false }),
    supabase.from("job_matches").select("*, job:jobs(*)").eq("user_id", user.id).order("match_score", { ascending: false }).limit(100),
    supabase.from("applications").select("*, job:jobs(title, company, location, application_url)").eq("user_id", user.id).order("updated_at", { ascending: false }),
    supabase.from("telegram_connections").select("*").eq("user_id", user.id).maybeSingle(),
    supabase.from("ai_tasks").select("*").eq("user_id", user.id).order("created_at", { ascending: false }).limit(15),
    supabase.from("ai_usage").select("*").eq("user_id", user.id).order("created_at", { ascending: false }).limit(100),
  ]);

  const allMatches = matches || [];
  const allApps = applications || [];

  const stats = {
    jobsDiscoveredToday: allMatches.filter((m) => m.created_at >= startIso).length,
    totalMatchedJobs: allMatches.length,
    highMatchJobs: allMatches.filter((m) => m.match_score >= 80).length,
    dreamCompanyJobs: allMatches.filter((m) => m.is_dream_company).length,
    applicationsToday: allApps.filter((a) => a.application_status === "Applied" && (a.submitted_at || "") >= startIso).length,
    totalApplications: allApps.length,
    appliedCount: allApps.filter((a) => a.application_status === "Applied").length,
    pendingApproval: allApps.filter((a) => a.application_status === "Awaiting Approval").length,
    interviewsCount: allApps.filter((a) => a.application_status === "Interview").length,
    manualRequiredCount: allApps.filter((a) => a.application_status === "Manual Action Required").length,
  };

  // Build 7-day activity chart series from real database timestamps
  const chartSeries: Array<{ day: string; discovered: number; applied: number }> = [];
  for (let offset = 6; offset >= 0; offset--) {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - offset);
    const dayKey = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    chartSeries.push({
      day: label,
      discovered: allMatches.filter((m) => m.created_at.slice(0, 10) === dayKey).length,
      applied: allApps.filter((a) => (a.submitted_at || a.created_at).slice(0, 10) === dayKey && a.application_status === "Applied").length,
    });
  }

  return NextResponse.json({
    profile,
    preferences,
    resumes: resumes || [],
    topMatches: allMatches.slice(0, 8),
    recentApplications: allApps.slice(0, 10),
    telegram,
    tasks: tasks || [],
    usage: usage || [],
    stats,
    chartSeries,
  });
}
