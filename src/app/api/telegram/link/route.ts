import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { generateSecureToken, hashToken } from "@/lib/crypto";
import { getTelegramConfig } from "@/lib/telegram/service";

export async function GET() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const [cfg, { data: connection }, { data: preferences }, { data: reports }] = await Promise.all([
    getTelegramConfig(),
    supabase.from("telegram_connections").select("*").eq("user_id", user.id).maybeSingle(),
    supabase.from("notification_preferences").select("*").eq("user_id", user.id).maybeSingle(),
    supabase
      .from("telegram_reports")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(10),
  ]);

  return NextResponse.json({
    botConfigured: Boolean(cfg.botToken && cfg.botUsername),
    botUsername: cfg.botUsername || null,
    webhookConfigured: cfg.webhookConfigured,
    connection,
    preferences,
    reports: reports || [],
  });
}

export async function POST() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const cfg = await getTelegramConfig();
  if (!cfg.botToken || !cfg.botUsername) {
    return NextResponse.json(
      {
        error:
          "Setup Required: Superadmin has not configured the centralized Telegram Bot Token & Username yet.",
        setupRequired: true,
      },
      { status: 503 }
    );
  }

  const rawToken = generateSecureToken(20);
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  const { error } = await supabase.from("telegram_link_tokens").insert({
    user_id: user.id,
    token_hash: tokenHash,
    expires_at: expiresAt,
  });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const deepLink = `https://t.me/${cfg.botUsername}?start=${rawToken}`;
  const qrDataUrl = await QRCode.toDataURL(deepLink, {
    width: 280,
    margin: 2,
    color: { dark: "#060B18", light: "#FFFFFF" },
  });

  return NextResponse.json({
    success: true,
    deepLink,
    qrDataUrl,
    expiresAt,
    botUsername: cfg.botUsername,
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
  const allowedFields = {
    telegram_daily_enabled: Boolean(body.telegram_daily_enabled),
    report_time: String(body.report_time || "20:00"),
    timezone: String(body.timezone || "UTC"),
    include_job_details: body.include_job_details ?? true,
    include_failed_apps: body.include_failed_apps ?? true,
    include_dream_companies: body.include_dream_companies ?? true,
    include_stats: body.include_stats ?? true,
    instant_alerts_enabled: body.instant_alerts_enabled ?? true,
  };

  const { data, error } = await supabase
    .from("notification_preferences")
    .upsert({ user_id: user.id, ...allowedFields }, { onConflict: "user_id" })
    .select("*")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ success: true, preferences: data });
}

export async function DELETE() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { error } = await supabase
    .from("telegram_connections")
    .update({
      connected: false,
      telegram_chat_id: null,
      disconnected_at: new Date().toISOString(),
    })
    .eq("user_id", user.id);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true });
}
