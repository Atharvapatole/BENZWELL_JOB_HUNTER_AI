import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient, writeAuditLog } from "@/lib/supabase/admin";

export async function GET() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const [
    { data: profile },
    { data: resumes },
    { data: preferences },
    { data: matches },
    { data: applications },
    { data: telegram },
    { data: reports },
    { data: interviewPreparations },
    { data: interviewSessions },
    { data: interviewSchedules },
    { data: interviewProgress },
    { data: interviewSettings },
    { data: careerAgentConversations },
  ] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", user.id).single(),
    supabase.from("resumes").select("*").eq("user_id", user.id),
    supabase.from("job_preferences").select("*").eq("user_id", user.id).single(),
    supabase.from("job_matches").select("*, job:jobs(*)").eq("user_id", user.id),
    supabase.from("applications").select("*, job:jobs(*)").eq("user_id", user.id),
    supabase.from("telegram_connections").select("*").eq("user_id", user.id).maybeSingle(),
    supabase.from("telegram_reports").select("*").eq("user_id", user.id),
    supabase.from("interview_preparations").select("*").eq("user_id", user.id),
    supabase.from("interview_sessions").select("*").eq("user_id", user.id),
    supabase.from("interview_schedules").select("*").eq("user_id", user.id),
    supabase.from("interview_progress").select("*").eq("user_id", user.id).maybeSingle(),
    supabase.from("interview_settings").select("*").eq("user_id", user.id).maybeSingle(),
    supabase.from("career_agent_conversations").select("*").eq("user_id", user.id),
  ]);

  const exportPayload = {
    exportedAt: new Date().toISOString(),
    platform: "BENZWELL AI",
    profile,
    preferences,
    resumes,
    jobMatches: matches,
    applications,
    telegramConnection: telegram,
    telegramReports: reports,
    interviewCoach: {
      preparations: interviewPreparations || [],
      sessions: interviewSessions || [],
      schedules: interviewSchedules || [],
      progress: interviewProgress || null,
      settings: interviewSettings || null,
    },
    careerAgentConversations: careerAgentConversations || [],
  };

  return new NextResponse(JSON.stringify(exportPayload, null, 2), {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="benzwell-ai-data-export-${new Date().toISOString().slice(0, 10)}.json"`,
    },
  });
}

export async function PATCH(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const full_name = String(body.full_name || "").trim();
  const mobile = String(body.mobile || "").trim();
  if (full_name.length < 2) {
    return NextResponse.json({ error: "Full name is required." }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("profiles")
    .update({ full_name, mobile })
    .eq("id", user.id)
    .select("*")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ success: true, profile: data });
}

export async function DELETE() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const admin = getSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "SUPABASE_SERVICE_ROLE_KEY is required for full account deletion." },
      { status: 503 }
    );
  }

  // Delete user files from storage first
  const [{ data: resumes }, { data: versions }] = await Promise.all([
    admin.from("resumes").select("original_file_path").eq("user_id", user.id),
    admin.from("resume_versions").select("storage_path").eq("user_id", user.id),
  ]);

  if (resumes?.length) {
    await admin.storage
      .from("resumes")
      .remove(resumes.map((r) => r.original_file_path).filter(Boolean));
  }
  if (versions?.length) {
    await admin.storage
      .from("resume-versions")
      .remove(versions.map((v) => v.storage_path).filter(Boolean) as string[]);
  }

  await writeAuditLog({
    userId: user.id,
    action: "account.deleted",
    resourceType: "profile",
    resourceId: user.id,
  });

  await supabase.auth.signOut();
  const { error } = await admin.auth.admin.deleteUser(user.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ success: true });
}
