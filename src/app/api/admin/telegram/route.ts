import { NextResponse } from "next/server";
import { requireSuperadmin } from "@/lib/auth/admin-guard";
import { encryptSecret, generateSecureToken } from "@/lib/crypto";
import { getPublicEnv } from "@/lib/env";
import { writeAuditLog } from "@/lib/supabase/admin";
import { callTelegramApi, getTelegramConfig } from "@/lib/telegram/service";

export async function POST(request: Request) {
  const guard = await requireSuperadmin();
  if (!guard.ok) return guard.response;
  const { admin, user } = guard;

  const body = await request.json();
  const action = String(body.action || "");
  const currentCfg = await getTelegramConfig();

  if (action === "save") {
    const botToken = String(body.bot_token || "").trim() || currentCfg.botToken;
    let botUsername = String(body.bot_username || "").trim().replace(/^@/, "") || currentCfg.botUsername;
    const webhookSecret =
      String(body.webhook_secret || "").trim() ||
      currentCfg.webhookSecret ||
      generateSecureToken(24);

    if (!botToken) {
      return NextResponse.json({ error: "Telegram Bot Token is required." }, { status: 400 });
    }

    // Validate with official Telegram getMe
    const me = await callTelegramApi<{ username: string; first_name: string }>(botToken, "getMe");
    if (!me.ok || !me.result) {
      return NextResponse.json(
        { error: `Telegram token validation failed: ${me.description || "Invalid token"}` },
        { status: 400 }
      );
    }

    botUsername = me.result.username || botUsername;

    await admin.from("admin_settings").upsert(
      {
        setting_key: "telegram_secrets",
        setting_value: {
          bot_token: encryptSecret(botToken),
          webhook_secret: encryptSecret(webhookSecret),
        },
        is_secret: true,
        updated_by: user.id,
      },
      { onConflict: "setting_key" }
    );

    await admin.from("admin_settings").upsert(
      {
        setting_key: "telegram_config",
        setting_value: {
          enabled: body.enabled ?? true,
          bot_username: botUsername,
          webhook_configured: currentCfg.webhookConfigured,
          last_webhook_activity: currentCfg.lastWebhookActivity,
        },
        is_secret: false,
        updated_by: user.id,
      },
      { onConflict: "setting_key" }
    );

    await writeAuditLog({
      userId: user.id,
      actorId: user.id,
      action: "admin.telegram_saved",
      metadata: { botUsername },
    });

    return NextResponse.json({ success: true, botUsername });
  }

  if (action === "test") {
    if (!currentCfg.botToken) {
      return NextResponse.json({ error: "Telegram bot token is not saved yet." }, { status: 400 });
    }
    const me = await callTelegramApi<{ username: string; id: number }>(
      currentCfg.botToken,
      "getMe"
    );
    if (!me.ok) {
      return NextResponse.json({ error: me.description || "Connection test failed" }, { status: 400 });
    }
    return NextResponse.json({ success: true, bot: me.result });
  }

  if (action === "register_webhook") {
    if (!currentCfg.botToken) {
      return NextResponse.json({ error: "Save Telegram Bot Token first." }, { status: 400 });
    }
    const appUrl = getPublicEnv().NEXT_PUBLIC_APP_URL.replace(/\/$/, "");
    const webhookUrl = `${appUrl}/api/telegram/webhook`;
    const secret = currentCfg.webhookSecret || generateSecureToken(24);

    const res = await callTelegramApi(currentCfg.botToken, "setWebhook", {
      url: webhookUrl,
      secret_token: secret,
      allowed_updates: ["message"],
    });

    if (!res.ok) {
      return NextResponse.json(
        { error: res.description || "Failed to register Telegram webhook" },
        { status: 400 }
      );
    }

    await admin.from("admin_settings").upsert(
      {
        setting_key: "telegram_config",
        setting_value: {
          enabled: true,
          bot_username: currentCfg.botUsername,
          webhook_configured: true,
          last_webhook_activity: currentCfg.lastWebhookActivity,
        },
        is_secret: false,
        updated_by: user.id,
      },
      { onConflict: "setting_key" }
    );

    return NextResponse.json({ success: true, webhookUrl });
  }

  if (action === "disconnect") {
    if (currentCfg.botToken) {
      await callTelegramApi(currentCfg.botToken, "deleteWebhook");
    }
    await admin.from("admin_settings").upsert(
      {
        setting_key: "telegram_config",
        setting_value: {
          enabled: false,
          bot_username: "",
          webhook_configured: false,
          last_webhook_activity: null,
        },
        is_secret: false,
        updated_by: user.id,
      },
      { onConflict: "setting_key" }
    );
    await admin.from("admin_settings").delete().eq("setting_key", "telegram_secrets");

    return NextResponse.json({ success: true });
  }

  return NextResponse.json({ error: "Invalid Telegram admin action" }, { status: 400 });
}
