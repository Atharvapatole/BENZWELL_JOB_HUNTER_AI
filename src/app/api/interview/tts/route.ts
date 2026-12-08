import crypto from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  loadInterviewVoiceSecrets,
  loadSuperadminInterviewConfig,
} from "@/lib/interview/types";

const ttsSchema = z.object({
  text: z.string().trim().min(1).max(2000),
  language: z.string().trim().max(24).default("en"),
  coachGender: z.enum(["female", "male"]).default("female"),
  rate: z.number().min(0.6).max(1.6).optional(),
});

// Bounded server-side audio cache to avoid regenerating identical audio on replays
const TTS_AUDIO_CACHE = new Map<string, { contentType: string; bytes: Uint8Array; createdAt: number }>();

function getCachedAudio(key: string) {
  const hit = TTS_AUDIO_CACHE.get(key);
  if (!hit) return null;
  if (Date.now() - hit.createdAt > 30 * 60_000) {
    TTS_AUDIO_CACHE.delete(key);
    return null;
  }
  return hit;
}

function setCachedAudio(key: string, contentType: string, bytes: Uint8Array) {
  if (TTS_AUDIO_CACHE.size >= 40) {
    const oldest = TTS_AUDIO_CACHE.keys().next().value;
    if (oldest) TTS_AUDIO_CACHE.delete(oldest);
  }
  TTS_AUDIO_CACHE.set(key, { contentType, bytes, createdAt: Date.now() });
}

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const parsed = ttsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid TTS payload" }, { status: 400 });
  }

  const admin = getSupabaseAdminClient();
  const [config, secrets] = await Promise.all([
    loadSuperadminInterviewConfig(admin),
    loadInterviewVoiceSecrets(admin),
  ]);

  if (!config.voice_enabled) {
    return NextResponse.json({ mode: "disabled" });
  }

  const provider = config.tts_provider || "browser_speech";
  if (provider === "browser_speech") {
    return NextResponse.json({
      mode: "browser_speech",
      rate: parsed.data.rate ?? config.voice_rate ?? 1.0,
      pitch: config.voice_pitch ?? 1.0,
    });
  }

  const cacheKey = crypto
    .createHash("sha256")
    .update(
      `${provider}|${parsed.data.language}|${parsed.data.coachGender}|${parsed.data.rate ?? config.voice_rate}|${parsed.data.text}`
    )
    .digest("hex");

  const cached = getCachedAudio(cacheKey);
  if (cached) {
    return new NextResponse(Buffer.from(cached.bytes), {
      status: 200,
      headers: {
        "Content-Type": cached.contentType,
        "X-Tts-Cache": "HIT",
        "X-Tts-Provider": provider,
      },
    });
  }

  if (!secrets.tts_api_key) {
    return NextResponse.json({
      mode: "browser_speech",
      fallbackReason: `${provider} API key not configured; using browser SpeechSynthesis fallback cleanly.`,
    });
  }

  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    let audioRes: Response;
    if (provider === "openai_tts") {
      const voice = parsed.data.coachGender === "female" ? "nova" : "onyx";
      audioRes = await fetch("https://api.openai.com/v1/audio/speech", {
        method: "POST",
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${secrets.tts_api_key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "gpt-4o-mini-tts",
          input: parsed.data.text,
          voice,
          speed: parsed.data.rate ?? config.voice_rate ?? 1.0,
        }),
      });
    } else if (provider === "elevenlabs") {
      const voiceId =
        parsed.data.coachGender === "female"
          ? "EXAVITQu4vr4xnSDxMaL"
          : "TxGEqnHWrfWFTfGW9XjX";
      audioRes = await fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`,
        {
          method: "POST",
          signal: controller.signal,
          headers: {
            "xi-api-key": secrets.tts_api_key,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            text: parsed.data.text,
            model_id: "eleven_multilingual_v2",
          }),
        }
      );
    } else if (provider === "custom_tts" && secrets.custom_tts_endpoint) {
      audioRes = await fetch(secrets.custom_tts_endpoint, {
        method: "POST",
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${secrets.tts_api_key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: parsed.data.text,
          language: parsed.data.language,
          gender: parsed.data.coachGender,
          rate: parsed.data.rate ?? config.voice_rate ?? 1.0,
        }),
      });
    } else {
      return NextResponse.json({
        mode: "browser_speech",
        fallbackReason: "Custom TTS endpoint missing; falling back to browser SpeechSynthesis.",
      });
    }

    if (!audioRes.ok) {
      const errText = await audioRes.text().catch(() => "");
      if (admin) {
        await admin.from("ai_usage_logs").insert({
          user_id: user.id,
          provider,
          model: provider,
          operation: "interview_tts",
          input_tokens: parsed.data.text.length,
          output_tokens: 0,
          latency_ms: Date.now() - startedAt,
          success: false,
          error_message: `HTTP ${audioRes.status}: ${errText.slice(0, 180)}`,
        });
      }
      return NextResponse.json({
        mode: "browser_speech",
        fallbackReason: `${provider} returned HTTP ${audioRes.status}; switched cleanly to browser voice.`,
      });
    }

    const buf = new Uint8Array(await audioRes.arrayBuffer());
    const contentType = audioRes.headers.get("content-type") || "audio/mpeg";
    setCachedAudio(cacheKey, contentType, buf);

    if (admin) {
      await admin.from("ai_usage_logs").insert({
        user_id: user.id,
        provider,
        model: provider,
        operation: "interview_tts",
        input_tokens: parsed.data.text.length,
        output_tokens: buf.byteLength,
        latency_ms: Date.now() - startedAt,
        success: true,
      });
    }

    return new NextResponse(Buffer.from(buf), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "X-Tts-Cache": "MISS",
        "X-Tts-Provider": provider,
      },
    });
  } catch (err) {
    return NextResponse.json({
      mode: "browser_speech",
      fallbackReason: err instanceof Error ? err.message : "TTS timeout; using browser SpeechSynthesis.",
    });
  } finally {
    clearTimeout(timer);
  }
}
