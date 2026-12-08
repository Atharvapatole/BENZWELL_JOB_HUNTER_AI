import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { decryptSecret } from "@/lib/crypto";
import {
  loadInterviewVoiceSecrets,
  loadSuperadminInterviewConfig,
} from "@/lib/interview/types";

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const admin = getSupabaseAdminClient();
  const [config, secrets] = await Promise.all([
    loadSuperadminInterviewConfig(admin),
    loadInterviewVoiceSecrets(admin),
  ]);

  const sttProvider = config.stt_provider || "browser_speech";
  if (sttProvider === "browser_speech") {
    return NextResponse.json({
      mode: "browser_speech",
      message: "Using browser-native SpeechRecognition.",
    });
  }

  const formData = await request.formData().catch(() => null);
  const file = formData?.get("audio");
  const language = String(formData?.get("language") || "en").split(/[-_]/)[0];

  if (!file || !(file instanceof File)) {
    return NextResponse.json({ error: "Audio file is required" }, { status: 400 });
  }

  if (file.size > 10 * 1024 * 1024) {
    return NextResponse.json({ error: "Audio clip exceeds 10MB cost guard limit." }, { status: 400 });
  }

  // Reuse configured STT key or fall back cleanly to configured Groq key if groq_whisper selected
  let apiKey = secrets.stt_api_key;
  if (!apiKey && sttProvider === "groq_whisper" && admin) {
    const { data: keyRow } = await admin
      .from("admin_settings")
      .select("setting_value")
      .eq("setting_key", "ai_provider_keys")
      .maybeSingle();
    const encGroq = (keyRow?.setting_value as Record<string, string> | undefined)?.groq;
    if (encGroq) {
      try {
        apiKey = decryptSecret(encGroq);
      } catch {
        apiKey = "";
      }
    }
  }

  if (!apiKey) {
    return NextResponse.json(
      { error: `${sttProvider} API key is not configured.`, fallback: "browser_speech" },
      { status: 503 }
    );
  }

  const upstreamForm = new FormData();
  upstreamForm.append("file", file, file.name || "answer.webm");
  upstreamForm.append("language", language || "en");
  upstreamForm.append(
    "model",
    sttProvider === "groq_whisper" ? "whisper-large-v3-turbo" : "whisper-1"
  );

  const endpoint =
    sttProvider === "groq_whisper"
      ? "https://api.groq.com/openai/v1/audio/transcriptions"
      : "https://api.openai.com/v1/audio/transcriptions";

  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      signal: controller.signal,
      headers: { Authorization: `Bearer ${apiKey}` },
      body: upstreamForm,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      if (admin) {
        await admin.from("ai_usage_logs").insert({
          user_id: user.id,
          provider: sttProvider,
          model: sttProvider,
          operation: "interview_stt",
          input_tokens: file.size,
          output_tokens: 0,
          latency_ms: Date.now() - startedAt,
          success: false,
          error_message: `HTTP ${res.status}: ${errText.slice(0, 180)}`,
        });
      }
      return NextResponse.json(
        { error: `Transcription error HTTP ${res.status}`, fallback: "browser_speech" },
        { status: 502 }
      );
    }

    const json = (await res.json()) as { text?: string };
    const transcript = (json.text || "").trim();

    if (admin) {
      await admin.from("ai_usage_logs").insert({
        user_id: user.id,
        provider: sttProvider,
        model: sttProvider,
        operation: "interview_stt",
        input_tokens: file.size,
        output_tokens: transcript.length,
        latency_ms: Date.now() - startedAt,
        success: true,
      });
    }

    return NextResponse.json({
      success: true,
      transcript,
      provider: sttProvider,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "STT timeout",
        fallback: "browser_speech",
      },
      { status: 504 }
    );
  } finally {
    clearTimeout(timer);
  }
}
