import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient, writeAuditLog } from "@/lib/supabase/admin";
import {
  localInterviewDateTimeToUtc,
  sanitizeReminderOffsets,
  syncScheduleReminders,
} from "@/lib/interview/reminders";
import { loadSuperadminInterviewConfig } from "@/lib/interview/types";
import { normalizeScheduleTime, normalizeTimezone } from "@/lib/scheduler/runner";

const createScheduleSchema = z.object({
  companyName: z.string().trim().min(1).max(160),
  jobTitle: z.string().trim().min(1).max(180),
  jobId: z.string().uuid().optional().nullable(),
  preparationId: z.string().uuid().optional().nullable(),
  interviewDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  interviewTime: z.string().regex(/^\d{1,2}:\d{2}$/),
  timezone: z.string().trim().min(2).max(80).default("Asia/Kolkata"),
  interviewType: z.string().trim().min(2).max(60).default("Technical"),
  locationOrLink: z.string().trim().max(500).optional().nullable(),
  notes: z.string().trim().max(3000).optional().nullable(),
  reminderOffsetsMinutes: z.array(z.number().int().min(5).max(10080)).optional(),
});

const patchScheduleSchema = z.object({
  id: z.string().uuid(),
  interviewDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  interviewTime: z.string().regex(/^\d{1,2}:\d{2}$/).optional(),
  timezone: z.string().trim().min(2).max(80).optional(),
  interviewType: z.string().trim().min(2).max(60).optional(),
  locationOrLink: z.string().trim().max(500).optional().nullable(),
  notes: z.string().trim().max(3000).optional().nullable(),
  status: z.enum(["Upcoming", "Completed", "Rescheduled", "Cancelled"]).optional(),
  reminderOffsetsMinutes: z.array(z.number().int().min(5).max(10080)).optional(),
});

export async function GET() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const [{ data: schedules }, { data: reminders }] = await Promise.all([
    supabase
      .from("interview_schedules")
      .select("*")
      .eq("user_id", user.id)
      .order("scheduled_at_utc", { ascending: true }),
    supabase
      .from("interview_reminders")
      .select("*")
      .eq("user_id", user.id)
      .order("scheduled_for_utc", { ascending: true }),
  ]);

  return NextResponse.json({
    schedules: schedules || [],
    reminders: reminders || [],
  });
}

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const parsed = createScheduleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid interview schedule payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const admin = getSupabaseAdminClient();
  const db = admin ?? supabase;
  const adminConfig = await loadSuperadminInterviewConfig(admin);
  if (!adminConfig.enabled) {
    return NextResponse.json(
      { error: "Interview Coach is currently disabled by an administrator." },
      { status: 403 }
    );
  }

  const tz = normalizeTimezone(parsed.data.timezone);
  const time = normalizeScheduleTime(parsed.data.interviewTime);
  const scheduledAtUtc = localInterviewDateTimeToUtc(parsed.data.interviewDate, time, tz);
  const offsets = sanitizeReminderOffsets(parsed.data.reminderOffsetsMinutes);

  const { data: schedule, error } = await db
    .from("interview_schedules")
    .insert({
      user_id: user.id,
      job_id: parsed.data.jobId ?? null,
      preparation_id: parsed.data.preparationId ?? null,
      company_name: parsed.data.companyName,
      job_title: parsed.data.jobTitle,
      interview_date: parsed.data.interviewDate,
      interview_time: time,
      timezone: tz,
      scheduled_at_utc: scheduledAtUtc,
      interview_type: parsed.data.interviewType,
      location_or_link: parsed.data.locationOrLink ?? null,
      notes: parsed.data.notes ?? null,
      status: "Upcoming",
      reminder_offsets_minutes: offsets,
    })
    .select("*")
    .single();

  if (error || !schedule) {
    return NextResponse.json(
      { error: error?.message || "Failed saving interview schedule" },
      { status: 400 }
    );
  }

  const reminderSync = await syncScheduleReminders({
    admin: db,
    userId: user.id,
    schedule,
    enabled: adminConfig.reminders_enabled,
  });

  await writeAuditLog({
    userId: user.id,
    action: "interview.schedule_created",
    resourceType: "interview_schedule",
    resourceId: schedule.id,
    metadata: {
      company: schedule.company_name,
      scheduledAtUtc,
      timezone: tz,
      remindersCreated: reminderSync.created,
    },
  });

  return NextResponse.json({
    success: true,
    schedule,
    reminderSync,
  });
}

export async function PATCH(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const parsed = patchScheduleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid schedule update" }, { status: 400 });
  }

  const admin = getSupabaseAdminClient();
  const db = admin ?? supabase;
  const adminConfig = await loadSuperadminInterviewConfig(admin);

  const { data: existing } = await db
    .from("interview_schedules")
    .select("*")
    .eq("id", parsed.data.id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: "Interview schedule not found" }, { status: 404 });
  }

  const nextDate = parsed.data.interviewDate ?? existing.interview_date;
  const nextTime = parsed.data.interviewTime
    ? normalizeScheduleTime(parsed.data.interviewTime)
    : existing.interview_time;
  const nextTz = parsed.data.timezone ? normalizeTimezone(parsed.data.timezone) : existing.timezone;
  const nextScheduledUtc = localInterviewDateTimeToUtc(nextDate, nextTime, nextTz);
  const nextOffsets = parsed.data.reminderOffsetsMinutes
    ? sanitizeReminderOffsets(parsed.data.reminderOffsetsMinutes)
    : existing.reminder_offsets_minutes;

  const dateTimeChanged =
    nextDate !== existing.interview_date ||
    nextTime !== existing.interview_time ||
    nextTz !== existing.timezone;

  const nextStatus =
    parsed.data.status ??
    (dateTimeChanged && existing.status === "Upcoming" ? "Upcoming" : existing.status);

  const { data: updated, error } = await db
    .from("interview_schedules")
    .update({
      interview_date: nextDate,
      interview_time: nextTime,
      timezone: nextTz,
      scheduled_at_utc: nextScheduledUtc,
      interview_type: parsed.data.interviewType ?? existing.interview_type,
      location_or_link:
        parsed.data.locationOrLink !== undefined
          ? parsed.data.locationOrLink
          : existing.location_or_link,
      notes: parsed.data.notes !== undefined ? parsed.data.notes : existing.notes,
      status: nextStatus,
      reminder_offsets_minutes: nextOffsets,
      updated_at: new Date().toISOString(),
    })
    .eq("id", existing.id)
    .eq("user_id", user.id)
    .select("*")
    .single();

  if (error || !updated) {
    return NextResponse.json({ error: error?.message || "Update failed" }, { status: 400 });
  }

  const reminderSync = await syncScheduleReminders({
    admin: db,
    userId: user.id,
    schedule: updated,
    enabled: adminConfig.reminders_enabled,
  });

  return NextResponse.json({
    success: true,
    schedule: updated,
    reminderSync,
  });
}

export async function DELETE(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const id = (searchParams.get("id") || "").trim();
  if (!id) return NextResponse.json({ error: "Schedule id is required" }, { status: 400 });

  const { error } = await supabase
    .from("interview_schedules")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ success: true });
}
