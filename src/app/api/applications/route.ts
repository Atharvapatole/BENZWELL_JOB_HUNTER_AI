import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { prepareApplicationForJob } from "@/lib/applications/engine";

export async function GET(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const statusFilter = searchParams.get("status") || "";

  let query = supabase
    .from("applications")
    .select("*, job:jobs(*)")
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false });

  if (statusFilter) {
    query = query.eq("application_status", statusFilter);
  }

  const { data: applications, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const withSignedUrls = await Promise.all(
    (applications || []).map(async (app) => {
      let resumeSignedUrl: string | null = null;
      if (app.resume_version_path) {
        const { data: signed } = await supabase.storage
          .from("resume-versions")
          .createSignedUrl(app.resume_version_path, 900);
        resumeSignedUrl = signed?.signedUrl ?? null;
      }
      return { ...app, resumeSignedUrl };
    })
  );

  return NextResponse.json({ applications: withSignedUrls });
}

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const jobId = String(body.jobId || "").trim();
  if (!jobId) {
    return NextResponse.json({ error: "jobId is required" }, { status: 400 });
  }

  try {
    const result = await prepareApplicationForJob({ userId: user.id, jobId });
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Preparation failed" },
      { status: 400 }
    );
  }
}
