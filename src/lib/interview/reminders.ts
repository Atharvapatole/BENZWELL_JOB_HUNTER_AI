import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  getLocalDateAndMinutes,
  normalizeScheduleTime,
  normalizeTimezone,
} from "@/lib/scheduler/runner";
import { loadSuperadminInterviewConfig } from "@/lib/interview/types";
import { sendInterviewCoachNotification } from "@/lib/telegram/service";
import type {
  InterviewReminderRecord,
  InterviewScheduleRecord,
} from "@/types/database";

/**
 * Converts a local interview date ("YYYY-MM-DD") and time ("HH:MM") in a given IANA timezone
 * into an exact UTC ISO string, safely accounting for DST transitions.
 */
export function localInterviewDateTimeToUtc(
  interviewDate: string,
  interviewTime: string,
  timeZone = "Asia/Kolkata"
): string {
  const tz = normalizeTimezone(timeZone);
  const dateMatch = interviewDate.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!dateMatch) {
    throw new Error("Invalid interview_date format; expected YYYY-MM-DD");
  }
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const normTime = normalizeScheduleTime(interviewTime);
  const [hour, minute] = normTime.split(":").map(Number);

  const desiredUtcWallMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  // Start with UTC guess and adjust iteratively by observed timezone offset (handles DST cleanly)
  let candidateMs = desiredUtcWallMs;
  for (let i = 0; i < 3; i += 1) {
    const observed = getLocalDateAndMinutes(new Date(candidateMs), tz);
    const [oYear, oMonth, oDay] = observed.localDate.split("-").map(Number);
    const observedWallMs = Date.UTC(oYear, oMonth - 1, oDay, observed.hour, observed.minute, 0, 0);
    const deltaMs = desiredUtcWallMs - observedWallMs;
    if (deltaMs === 0) break;
    candidateMs += deltaMs;
  }

  return new Date(candidateMs).toISOString();
}

export function sanitizeReminderOffsets(offsets: unknown): number[] {
  if (!Array.isArray(offsets)) return [1440, 180, 30];
  const valid = Array.from(
    new Set(
      offsets
        .map((n) => Math.round(Number(n)))
        .filter((n) => Number.isFinite(n) && n >= 5 && n <= 10080)
    )
  ).sort((a, b) => b - a);
  return valid.length > 0 ? valid : [1440, 180, 30];
}

export async function syncScheduleReminders(params: {
  admin?: SupabaseClient;
  userId: string;
  schedule: Pick<
    InterviewScheduleRecord,
    "id" | "scheduled_at_utc" | "status" | "reminder_offsets_minutes"
  >;
  enabled?: boolean;
  now?: Date;
}): Promise<{ cancelled: number; created: number }> {
  const admin = params.admin ?? getSupabaseAdminClient();
  if (!admin) return { cancelled: 0, created: 0 };

  const now = params.now ?? new Date();
  const interviewMs = Date.parse(params.schedule.scheduled_at_utc);
  const offsets = sanitizeReminderOffsets(params.schedule.reminder_offsets_minutes);

  const desiredRows: Array<{
    user_id: string;
    schedule_id: string;
    offset_minutes: number;
    scheduled_for_utc: string;
    status: "pending";
    idempotency_key: string;
    retry_count: number;
  }> = [];

  if (params.enabled !== false && params.schedule.status === "Upcoming" && !Number.isNaN(interviewMs)) {
    for (const offset of offsets) {
      const remindAtMs = interviewMs - offset * 60_000;
      if (remindAtMs < now.getTime() - 10 * 60_000) continue;

      desiredRows.push({
        user_id: params.userId,
        schedule_id: params.schedule.id,
        offset_minutes: offset,
        scheduled_for_utc: new Date(remindAtMs).toISOString(),
        status: "pending",
        idempotency_key: `interview-rem:${params.schedule.id}:${params.schedule.scheduled_at_utc}:${offset}`,
        retry_count: 0,
      });
    }
  }

  const desiredKeySet = new Set(desiredRows.map((r) => r.idempotency_key));

  // Cancel only stale/obsolete pending reminders (leaving identical active reminders untouched)
  const { data: priorPending } = await admin
    .from("interview_reminders")
    .select("id, idempotency_key")
    .eq("schedule_id", params.schedule.id)
    .eq("user_id", params.userId)
    .eq("status", "pending");

  const existingValidKeys = new Set<string>();
  const obsoleteIds: string[] = [];
  for (const row of priorPending || []) {
    const k = String(row.idempotency_key || "");
    if (desiredKeySet.has(k)) {
      existingValidKeys.add(k);
    } else if (row.id) {
      obsoleteIds.push(String(row.id));
    }
  }

  if (obsoleteIds.length > 0) {
    await admin
      .from("interview_reminders")
      .update({ status: "cancelled" })
      .in("id", obsoleteIds);
  }

  const rowsToCreate = desiredRows.filter((r) => !existingValidKeys.has(r.idempotency_key));
  if (rowsToCreate.length === 0) {
    return { cancelled: obsoleteIds.length, created: 0 };
  }

  const { error } = await admin
    .from("interview_reminders")
    .upsert(rowsToCreate, { onConflict: "idempotency_key", ignoreDuplicates: true });

  return {
    cancelled: obsoleteIds.length,
    created: error ? 0 : rowsToCreate.length,
  };
}

export async function processDueInterviewReminders(params?: {
  admin?: SupabaseClient;
  now?: Date;
  fetchImpl?: typeof fetch;
}): Promise<{
  processed: number;
  sent: number;
  cancelled: number;
  failed: number;
}> {
  const admin = params?.admin ?? getSupabaseAdminClient();
  if (!admin) return { processed: 0, sent: 0, cancelled: 0, failed: 0 };

  const adminConfig = await loadSuperadminInterviewConfig(admin);
  if (!adminConfig.enabled || !adminConfig.reminders_enabled) {
    return { processed: 0, sent: 0, cancelled: 0, failed: 0 };
  }

  const now = params?.now ?? new Date();
  const { data: dueReminders } = await admin
    .from("interview_reminders")
    .select("*")
    .eq("status", "pending")
    .lte("scheduled_for_utc", now.toISOString())
    .order("scheduled_for_utc", { ascending: true })
    .limit(30);

  const reminders = (dueReminders || []) as InterviewReminderRecord[];
  if (reminders.length === 0) {
    return { processed: 0, sent: 0, cancelled: 0, failed: 0 };
  }

  const scheduleIds = Array.from(new Set(reminders.map((r) => r.schedule_id)));
  const { data: scheduleRows } = await admin
    .from("interview_schedules")
    .select("*")
    .in("id", scheduleIds);

  const scheduleMap = new Map<string, InterviewScheduleRecord>();
  for (const row of (scheduleRows || []) as InterviewScheduleRecord[]) {
    scheduleMap.set(row.id, row);
  }

  let sentCount = 0;
  let cancelledCount = 0;
  let failedCount = 0;

  for (const reminder of reminders) {
    const schedule = scheduleMap.get(reminder.schedule_id);
    if (!schedule || schedule.status !== "Upcoming") {
      await admin
        .from("interview_reminders")
        .update({ status: "cancelled" })
        .eq("id", reminder.id);
      cancelledCount += 1;
      continue;
    }

    const delivery = await sendInterviewCoachNotification({
      admin,
      userId: reminder.user_id,
      type: "interview_reminder",
      payload: {
        companyName: schedule.company_name,
        jobTitle: schedule.job_title,
        scheduledDate: schedule.interview_date,
        scheduledTime: schedule.interview_time,
        timezone: schedule.timezone,
        offsetMinutes: reminder.offset_minutes,
        locationOrLink: schedule.location_or_link,
      },
      fetchImpl: params?.fetchImpl,
    });

    if (delivery.ok) {
      await admin
        .from("interview_reminders")
        .update({
          status: "sent",
          sent_at: now.toISOString(),
          error_message: null,
        })
        .eq("id", reminder.id);
      sentCount += 1;
    } else if (delivery.skippedReason) {
      // Telegram disabled or disconnected for this user — do not spam retries
      await admin
        .from("interview_reminders")
        .update({
          status: "cancelled",
          error_message: delivery.skippedReason,
        })
        .eq("id", reminder.id);
      cancelledCount += 1;
    } else {
      const nextRetry = (reminder.retry_count || 0) + 1;
      await admin
        .from("interview_reminders")
        .update({
          retry_count: nextRetry,
          status: nextRetry >= 3 ? "failed" : "pending",
          error_message: delivery.error || "Telegram reminder delivery failed",
        })
        .eq("id", reminder.id);
      failedCount += 1;
    }
  }

  return {
    processed: reminders.length,
    sent: sentCount,
    cancelled: cancelledCount,
    failed: failedCount,
  };
}
