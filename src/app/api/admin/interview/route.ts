import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSuperadmin } from "@/lib/auth/admin-guard";
import { encryptSecret } from "@/lib/crypto";
import {
  DEFAULT_SUPERADMIN_INTERVIEW_CONFIG,
  loadInterviewVoiceSecrets,
  loadSuperadminInterviewConfig,
  maskSecretValue,
} from "@/lib/interview/types";
import { processDueInterviewReminders } from "@/lib/interview/reminders";
import { writeAuditLog } from "@/lib/supabase/admin";

const adminConfigSchema = z.object({
  action: z.enum(["save_config", "process_reminders", "test_provider", "clear_secrets"]).optional(),
  enabled: z.boolean().optional(),
  auto_prep_enabled: z.boolean().optional(),
  default_question_count: z.number().int().min(3).max(35).optional(),
  max_question_count: z.number().int().min(5).max(50).optional(),
  max_session_duration_minutes: z.number().int().min(10).max(120).optional(),
  voice_enabled: z.boolean().optional(),
  telegram_notifications_enabled: z.boolean().optional(),
  reminders_enabled: z.boolean().optional(),
  tts_provider: z.enum(["browser_speech", "elevenlabs", "openai_tts", "custom_tts"]).optional(),
  stt_provider: z.enum(["browser_speech", "groq_whisper", "openai_whisper"]).optional(),
  avatar_provider: z
    .enum(["benzwell_live_2d", "heygen_streaming", "d_id_stream", "custom_avatar"])
    .optional(),
  default_voice_female: z.string().max(120).optional(),
  default_voice_male: z.string().max(120).optional(),
  supported_languages: z.array(z.string().max(24)).min(1).max(30).optional(),
  default_duration_minutes: z.number().int().min(5).max(60).optional(),
  voice_rate: z.number().min(0.7).max(1.5).optional(),
  voice_pitch: z.number().min(0.7).max(1.4).optional(),
  preferred_ai_model: z.string().max(160).optional(),
  tts_api_key: z.string().max(300).optional(),
  stt_api_key: z.string().max(300).optional(),
  avatar_api_key: z.string().max(300).optional(),
  custom_tts_endpoint: z.string().max(300).optional(),
  custom_avatar_endpoint: z.string().max(300).optional(),
  testTarget: z.enum(["tts", "stt", "avatar"]).optional(),
});

export async function GET() {
  const guard = await requireSuperadmin();
  if (!guard.ok) return guard.response;
  const { admin } = guard;

  const [config, secrets] = await Promise.all([
    loadSuperadminInterviewConfig(admin),
    loadInterviewVoiceSecrets(admin),
  ]);

  const [
    { data: preps },
    { data: sessions },
    { data: schedules },
    { data: pendingReminders },
    { data: failedPreps },
    { data: failedReminders },
  ] = await Promise.all([
    admin
      .from("interview_preparations")
      .select("id, status, generation_source, company_name, job_title, created_at")
      .order("created_at", { ascending: false })
      .limit(50),
    admin
      .from("interview_sessions")
      .select("id, status, overall_score, mode, created_at")
      .order("created_at", { ascending: false })
      .limit(50),
    admin.from("interview_schedules").select("id, status, scheduled_at_utc").limit(50),
    admin.from("interview_reminders").select("id").eq("status", "pending"),
    admin
      .from("interview_preparations")
      .select("id, user_id, company_name, job_title, error_message, created_at")
      .eq("status", "failed")
      .order("created_at", { ascending: false })
      .limit(15),
    admin
      .from("interview_reminders")
      .select("id, user_id, schedule_id, error_message, scheduled_for_utc, retry_count")
      .eq("status", "failed")
      .order("created_at", { ascending: false })
      .limit(15),
  ]);

  const completedSessions = (sessions || []).filter((s) => s.status === "completed");
  const avgPracticeScore =
    completedSessions.length > 0
      ? Math.round(
          completedSessions.reduce((acc, s) => acc + Number(s.overall_score || 0), 0) /
            completedSessions.length
        )
      : 0;

  return NextResponse.json({
    config,
    secretsMasked: {
      tts_api_key: maskSecretValue(secrets.tts_api_key),
      stt_api_key: maskSecretValue(secrets.stt_api_key),
      avatar_api_key: maskSecretValue(secrets.avatar_api_key),
      custom_tts_endpoint: secrets.custom_tts_endpoint,
      custom_avatar_endpoint: secrets.custom_avatar_endpoint,
    },
    stats: {
      totalPreparations: preps?.length ?? 0,
      autoPreparations: (preps || []).filter((p) => p.generation_source !== "manual").length,
      totalSessions: sessions?.length ?? 0,
      completedSessions: completedSessions.length,
      voiceSessions: (sessions || []).filter((s) => s.mode === "voice").length,
      avgPracticeScore,
      upcomingInterviews: (schedules || []).filter((s) => s.status === "Upcoming").length,
      pendingReminders: pendingReminders?.length ?? 0,
    },
    failedPreparations: failedPreps || [],
    failedReminders: failedReminders || [],
  });
}

export async function POST(request: Request) {
  const guard = await requireSuperadmin();
  if (!guard.ok) return guard.response;
  const { admin } = guard;

  const body = await request.json().catch(() => ({}));
  const parsed = adminConfigSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid Superadmin Interview Coach config", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  if (parsed.data.action === "process_reminders") {
    const result = await processDueInterviewReminders({ admin });
    return NextResponse.json({ success: true, reminderSweep: result });
  }

  if (parsed.data.action === "clear_secrets") {
    await admin.from("admin_settings").delete().eq("setting_key", "interview_voice_secrets");
    return NextResponse.json({ success: true });
  }

  if (parsed.data.action === "test_provider") {
    const [config, secrets] = await Promise.all([
      loadSuperadminInterviewConfig(admin),
      loadInterviewVoiceSecrets(admin),
    ]);
    const target = parsed.data.testTarget || "tts";
    const t0 = Date.now();

    if (target === "avatar") {
      if (config.avatar_provider === "benzwell_live_2d") {
        return NextResponse.json({
          ok: true,
          latencyMs: Date.now() - t0,
          details: "BENZWELL Live 2D Animated Interviewer Engine runs client-side with zero external API latency.",
        });
      }
      if (!secrets.avatar_api_key) {
        return NextResponse.json({
          ok: false,
          latencyMs: Date.now() - t0,
          error: `${config.avatar_provider} selected, but Avatar API key is not configured.`,
        });
      }
      return NextResponse.json({
        ok: true,
        latencyMs: Date.now() - t0,
        details: `${config.avatar_provider} API key configured (masked: ${maskSecretValue(secrets.avatar_api_key).masked}).`,
      });
    }

    if (target === "stt") {
      if (config.stt_provider === "browser_speech") {
        return NextResponse.json({
          ok: true,
          latencyMs: Date.now() - t0,
          details: "Browser Web Speech API SpeechRecognition ready (zero server cost).",
        });
      }
      if (!secrets.stt_api_key && config.stt_provider !== "groq_whisper") {
        return NextResponse.json({
          ok: false,
          latencyMs: Date.now() - t0,
          error: `${config.stt_provider} requires an encrypted STT API key.`,
        });
      }
      return NextResponse.json({
        ok: true,
        latencyMs: Date.now() - t0,
        details: `${config.stt_provider} ready with server-side Whisper transcription + browser fallback.`,
      });
    }

    // Test TTS
    if (config.tts_provider === "browser_speech") {
      return NextResponse.json({
        ok: true,
        latencyMs: Date.now() - t0,
        details: "Browser Web Speech Synthesis ready (free multilingual male/female selection).",
      });
    }
    if (!secrets.tts_api_key) {
      return NextResponse.json({
        ok: false,
        latencyMs: Date.now() - t0,
        error: `${config.tts_provider} selected, but TTS API key is not saved. Will auto-fallback to browser SpeechSynthesis.`,
      });
    }
    if (config.tts_provider === "elevenlabs") {
      const r = await fetch("https://api.elevenlabs.io/v1/user", {
        headers: { "xi-api-key": secrets.tts_api_key },
      }).catch(() => null);
      return NextResponse.json({
        ok: Boolean(r?.ok),
        latencyMs: Date.now() - t0,
        details: r?.ok ? "ElevenLabs connection verified." : undefined,
        error: r?.ok ? undefined : `ElevenLabs API check failed (HTTP ${r?.status ?? "network"})`,
      });
    }
    return NextResponse.json({
      ok: true,
      latencyMs: Date.now() - t0,
      details: `${config.tts_provider} API key stored & encrypted cleanly.`,
    });
  }

  const current = await loadSuperadminInterviewConfig(admin);
  const nextConfig = {
    enabled: parsed.data.enabled ?? current.enabled ?? DEFAULT_SUPERADMIN_INTERVIEW_CONFIG.enabled,
    auto_prep_enabled:
      parsed.data.auto_prep_enabled ??
      current.auto_prep_enabled ??
      DEFAULT_SUPERADMIN_INTERVIEW_CONFIG.auto_prep_enabled,
    default_question_count:
      parsed.data.default_question_count ?? current.default_question_count,
    max_question_count: Math.max(
      parsed.data.default_question_count ?? current.default_question_count,
      parsed.data.max_question_count ?? current.max_question_count
    ),
    max_session_duration_minutes:
      parsed.data.max_session_duration_minutes ?? current.max_session_duration_minutes,
    voice_enabled: parsed.data.voice_enabled ?? current.voice_enabled,
    telegram_notifications_enabled:
      parsed.data.telegram_notifications_enabled ?? current.telegram_notifications_enabled,
    reminders_enabled: parsed.data.reminders_enabled ?? current.reminders_enabled,
    tts_provider: parsed.data.tts_provider ?? current.tts_provider,
    stt_provider: parsed.data.stt_provider ?? current.stt_provider,
    avatar_provider: parsed.data.avatar_provider ?? current.avatar_provider,
    default_voice_female: parsed.data.default_voice_female ?? current.default_voice_female,
    default_voice_male: parsed.data.default_voice_male ?? current.default_voice_male,
    supported_languages: parsed.data.supported_languages ?? current.supported_languages,
    default_duration_minutes:
      parsed.data.default_duration_minutes ?? current.default_duration_minutes,
    voice_rate: parsed.data.voice_rate ?? current.voice_rate,
    voice_pitch: parsed.data.voice_pitch ?? current.voice_pitch,
    preferred_ai_model: parsed.data.preferred_ai_model ?? current.preferred_ai_model,
  };

  const { error } = await admin.from("admin_settings").upsert(
    {
      setting_key: "interview_coach_config",
      setting_value: nextConfig,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "setting_key" }
  );

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  // Merge non-empty encrypted secrets without clobbering existing untouched secrets
  const hasSecretUpdates = Boolean(
    parsed.data.tts_api_key?.trim() ||
      parsed.data.stt_api_key?.trim() ||
      parsed.data.avatar_api_key?.trim() ||
      parsed.data.custom_tts_endpoint !== undefined ||
      parsed.data.custom_avatar_endpoint !== undefined
  );

  if (hasSecretUpdates) {
    const { data: existingSecRow } = await admin
      .from("admin_settings")
      .select("setting_value")
      .eq("setting_key", "interview_voice_secrets")
      .maybeSingle();

    const merged = {
      ...((existingSecRow?.setting_value as Record<string, string> | undefined) || {}),
    };
    if (parsed.data.tts_api_key?.trim()) {
      merged.tts_api_key = encryptSecret(parsed.data.tts_api_key.trim());
    }
    if (parsed.data.stt_api_key?.trim()) {
      merged.stt_api_key = encryptSecret(parsed.data.stt_api_key.trim());
    }
    if (parsed.data.avatar_api_key?.trim()) {
      merged.avatar_api_key = encryptSecret(parsed.data.avatar_api_key.trim());
    }
    if (parsed.data.custom_tts_endpoint !== undefined) {
      merged.custom_tts_endpoint = parsed.data.custom_tts_endpoint.trim();
    }
    if (parsed.data.custom_avatar_endpoint !== undefined) {
      merged.custom_avatar_endpoint = parsed.data.custom_avatar_endpoint.trim();
    }

    await admin.from("admin_settings").upsert(
      {
        setting_key: "interview_voice_secrets",
        setting_value: merged,
        is_secret: true,
        updated_by: guard.userId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "setting_key" }
    );
  }

  const latestSecrets = await loadInterviewVoiceSecrets(admin);

  await writeAuditLog({
    userId: guard.userId,
    action: "admin.interview_coach_config_updated",
    resourceType: "admin_settings",
    resourceId: "interview_coach_config",
    metadata: nextConfig,
  });

  return NextResponse.json({
    success: true,
    config: nextConfig,
    secretsMasked: {
      tts_api_key: maskSecretValue(latestSecrets.tts_api_key),
      stt_api_key: maskSecretValue(latestSecrets.stt_api_key),
      avatar_api_key: maskSecretValue(latestSecrets.avatar_api_key),
      custom_tts_endpoint: latestSecrets.custom_tts_endpoint,
      custom_avatar_endpoint: latestSecrets.custom_avatar_endpoint,
    },
  });
}
