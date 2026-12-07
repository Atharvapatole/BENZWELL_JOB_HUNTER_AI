import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { hashToken } from "@/lib/crypto";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { ensureUserProfileExists } from "@/lib/supabase/profile";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  TELEGRAM_TOKEN_TTL_MS,
  buildTelegramDeepLink,
  generateTelegramLinkToken,
  getTelegramConfig,
  invalidatePreviousTelegramTokens,
} from "@/lib/telegram/service";

export async function GET() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await ensureUserProfileExists(user, supabase);
  const db = getSupabaseAdminClient() ?? supabase;
  const nowIso = new Date().toISOString();

  const [
    { data: conn },
    { data: prefs },
    { data: reports },
    { data: pendingTokenRows, error: pendingErr },
    cfg,
  ] = await Promise.all([
    db.from("telegram_connections").select("*").eq("user_id", user.id).maybeSingle(),
    db.from("notification_preferences").select("*").eq("user_id", user.id).maybeSingle(),
    db
      .from("telegram_reports")
      .select("*")
      .eq("user_id", user.id)
      .order("sent_at", { ascending: false })
      .limit(15),
    db
      .from("telegram_link_tokens")
      .select("expires_at")
      .eq("user_id", user.id)
      .is("used_at", null)
      .is("invalidated_at", null)
      .gt("expires_at", nowIso)
      .order("created_at", { ascending: false })
      .limit(1),
    getTelegramConfig(),
  ]);

  let pendingTokenExpiresAt: string | null = pendingTokenRows?.[0]?.expires_at ?? null;
  if (pendingErr && pendingErr.message.includes("invalidated_at")) {
    const { data: legacyPending } = await db
      .from("telegram_link_tokens")
      .select("expires_at")
      .eq("user_id", user.id)
      .is("used_at", null)
      .gt("expires_at", nowIso)
      .order("created_at", { ascending: false })
      .limit(1);
    pendingTokenExpiresAt = legacyPending?.[0]?.expires_at ?? null;
  }

  return NextResponse.json({
    connection: conn,
    preferences: prefs,
    reports: reports || [],
    botUsername: cfg.botUsername,
    botConfigured: Boolean(cfg.botToken && cfg.botUsername && cfg.enabled),
    webhookConfigured: cfg.webhookConfigured,
    pendingTokenExpiresAt,
  });
}

export async function POST() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await ensureUserProfileExists(user, supabase);
  const admin = getSupabaseAdminClient();
  const db = admin ?? supabase;

  const cfg = await getTelegramConfig(admin ?? undefined);
  if (!cfg.botToken || !cfg.botUsername) {
    return NextResponse.json(
      {
        error:
          "Telegram bot is not configured yet. Ask the Superadmin to set Bot Token and Bot Username.",
      },
      { status: 400 }
    );
  }
  if (!cfg.enabled) {
    return NextResponse.json(
      { error: "Telegram integration is currently disabled by Superadmin." },
      { status: 403 }
    );
  }

  // Invalidate any previously issued unused tokens for this user
  await invalidatePreviousTelegramTokens(db, user.id);

  const rawToken = generateTelegramLinkToken();
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + TELEGRAM_TOKEN_TTL_MS).toISOString();

  const { error: insertErr } = await db.from("telegram_link_tokens").insert({
    user_id: user.id,
    token_hash: tokenHash,
    expires_at: expiresAt,
  });

  if (insertErr) {
    return NextResponse.json(
      { error: `Failed to issue Telegram verification token: ${insertErr.message}` },
      { status: 500 }
    );
  }

  const deepLink = buildTelegramDeepLink(cfg.botUsername, rawToken);
  const qrDataUrl = await QRCode.toDataURL(deepLink, {
    width: 280,
    margin: 2,
    color: { dark: "#0F172A", light: "#FFFFFF" },
  });

  return NextResponse.json({
    token: rawToken,
    deepLink,
    qrDataUrl,
    expiresAt,
    ttlSeconds: Math.floor(TELEGRAM_TOKEN_TTL_MS / 1000),
    botUsername: cfg.botUsername,
  });
}

export async function PATCH(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await ensureUserProfileExists(user, supabase);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) {
    return NextResponse.json({ error: "Invalid request payload" }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("notification_preferences")
    .upsert(
      {
        user_id: user.id,
        telegram_daily_enabled: Boolean(body.telegram_daily_enabled),
        report_time: typeof body.report_time === "string" && body.report_time ? body.report_time : "09:00",
        timezone: typeof body.timezone === "string" && body.timezone ? body.timezone : "UTC",
        include_job_details: body.include_job_details !== false,
        include_failed_apps: body.include_failed_apps !== false,
        include_dream_companies: body.include_dream_companies !== false,
        include_stats: body.include_stats !== false,
        instant_alerts_enabled: Boolean(body.instant_alerts_enabled),
      },
      { onConflict: "user_id" }
    )
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ preferences: data });
}

export async function DELETE() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const db = getSupabaseAdminClient() ?? supabase;
  const nowIso = new Date().toISOString();

  await invalidatePreviousTelegramTokens(db, user.id);

  let { error } = await db
    .from("telegram_connections")
    .update({
      connected: false,
      is_active: false,
      telegram_chat_id: null,
      telegram_user_id: null,
      disconnected_at: nowIso,
      last_error: null,
    })
    .eq("user_id", user.id);

  if (error && error.message.includes("column")) {
    const retry = await db
      .from("telegram_connections")
      .update({
        connected: false,
        telegram_chat_id: null,
        disconnected_at: nowIso,
      })
      .eq("user_id", user.id);
    error = retry.error;
  }

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true });
}
