import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient, writeAuditLog } from "@/lib/supabase/admin";
import { getTodayApplicationCount } from "@/lib/applications/engine";
import { APPLICATION_STATUSES } from "@/types/database";

const patchSchema = z.object({
  action: z.enum([
    "approve",
    "mark_applied",
    "mark_manual_required",
    "update_status",
    "update_draft",
  ]),
  status: z.enum(APPLICATION_STATUSES).optional(),
  cover_letter: z.string().optional(),
  prepared_answers: z
    .array(
      z.object({
        question: z.string(),
        answer: z.string(),
        requires_user_review: z.boolean(),
      })
    )
    .optional(),
  submission_reference: z.string().optional(),
  confirmation_data: z.record(z.string(), z.unknown()).optional(),
});

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const [{ data: app }, { data: logs }] = await Promise.all([
    supabase
      .from("applications")
      .select("*, job:jobs(*)")
      .eq("id", id)
      .eq("user_id", user.id)
      .single(),
    supabase
      .from("application_logs")
      .select("*")
      .eq("application_id", id)
      .eq("user_id", user.id)
      .order("created_at", { ascending: false }),
  ]);

  if (!app) return NextResponse.json({ error: "Application not found" }, { status: 404 });

  let resumeSignedUrl: string | null = null;
  if (app.resume_version_path) {
    const { data: signed } = await supabase.storage
      .from("resume-versions")
      .createSignedUrl(app.resume_version_path, 900);
    resumeSignedUrl = signed?.signedUrl ?? null;
  }

  return NextResponse.json({ application: { ...app, resumeSignedUrl }, logs: logs || [] });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid update payload" },
      { status: 400 }
    );
  }

  const { data: existing } = await supabase
    .from("applications")
    .select("*, job:jobs(*)")
    .eq("id", id)
    .eq("user_id", user.id)
    .single();

  if (!existing) return NextResponse.json({ error: "Application not found" }, { status: 404 });

  const { data: prefs } = await supabase
    .from("job_preferences")
    .select("daily_application_limit")
    .eq("user_id", user.id)
    .single();

  const dailyLimit = prefs?.daily_application_limit ?? 10;
  const admin = getSupabaseAdminClient();
  const updates: Record<string, unknown> = {};
  let logEvent = "application.updated";

  if (parsed.data.action === "update_draft") {
    if (parsed.data.cover_letter !== undefined) updates.cover_letter = parsed.data.cover_letter;
    if (parsed.data.prepared_answers !== undefined)
      updates.prepared_answers = parsed.data.prepared_answers;
    logEvent = "application.draft_edited";
  } else if (parsed.data.action === "approve") {
    // Respect platform capability: never pretend external redirect auto-submitted
    if (existing.submission_method === "external_redirect") {
      updates.application_status = "Manual Action Required";
      logEvent = "application.approved_manual_redirect";
    } else {
      updates.application_status = "Ready to Apply";
      logEvent = "application.approved_for_smart_apply";
    }
  } else if (parsed.data.action === "mark_applied") {
    if (existing.application_status === "Applied") {
      return NextResponse.json(
        { error: "This application is already marked as Applied." },
        { status: 400 }
      );
    }
    const todayCount = await getTodayApplicationCount(user.id);
    if (todayCount >= dailyLimit) {
      return NextResponse.json(
        { error: `Daily application limit (${dailyLimit}/day) reached.` },
        { status: 429 }
      );
    }
    updates.application_status = "Applied";
    updates.submitted_at = new Date().toISOString();
    updates.submission_reference =
      parsed.data.submission_reference || `USER-CONFIRMED-${Date.now()}`;
    updates.confirmation_data = parsed.data.confirmation_data || {
      confirmedBy: "user_or_extension",
      confirmedAt: new Date().toISOString(),
    };
    logEvent = "application.applied_confirmed";
  } else if (parsed.data.action === "mark_manual_required") {
    updates.application_status = "Manual Action Required";
    logEvent = "application.manual_action_required";
  } else if (parsed.data.action === "update_status" && parsed.data.status) {
    updates.application_status = parsed.data.status;
    logEvent = `application.status_${parsed.data.status.toLowerCase().replace(/\s+/g, "_")}`;
  }

  const { data: updated, error } = await supabase
    .from("applications")
    .update(updates)
    .eq("id", id)
    .eq("user_id", user.id)
    .select("*, job:jobs(*)")
    .single();

  if (error || !updated) {
    return NextResponse.json({ error: error?.message || "Update failed" }, { status: 400 });
  }

  await supabase.from("application_logs").insert({
    application_id: id,
    user_id: user.id,
    event: logEvent,
    details: updates,
  });

  if (admin) {
    await writeAuditLog({
      userId: user.id,
      action: logEvent,
      resourceType: "application",
      resourceId: id,
    });
  }

  return NextResponse.json({ success: true, application: updated });
}
