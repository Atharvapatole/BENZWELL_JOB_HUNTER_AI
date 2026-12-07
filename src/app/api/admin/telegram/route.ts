import { NextResponse } from "next/server";
import { requireSuperadmin } from "@/lib/auth/admin-guard";
import { encryptSecret, generateSecureToken } from "@/lib/crypto";
import { getPublicEnv } from "@/lib/env";
import { writeAuditLog } from "@/lib/supabase/admin";
import {
  callTelegramApi,
  getTelegramConfig,
  getTelegramWebhookInfo,
  normalizeBotUsername,
  sendTelegramMessageWithRetry,
} from "@/lib/telegram/service";

export async function POST(request: Request) {
  const guard = await requireSuperadmin();
  if (!guard.ok) return guard.response;
  const { admin, userId } = guard;

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action || "");
  const currentCfg = await getTelegramConfig(admin);
  const appUrl = getPublicEnv().NEXT_PUBLIC_APP_URL.replace(/\/$/, "");
  const defaultWebhookUrl = `${appUrl}/api/telegram/webhook`;

  if (action === "save") {
    const botToken = String(body.bot_token || "").trim() || currentCfg.botToken;
    let botUsername =
      normalizeBotUsername(String(body.bot_username || "")) || currentCfg.botUsername;
    const webhookSecret =
      String(body.webhook_secret || "").trim() ||
      currentCfg.webhookSecret ||
      generateSecureToken(24);
    const webhookUrl =
      String(body.webhook_url || "").trim() || currentCfg.webhookUrl || defaultWebhookUrl;

    if (!botToken) {
      return NextResponse.json({ error: "Telegram Bot Token is required." }, { status: 400 });
    }

    const me = await callTelegramApi<{ username: string; first_name: string }>(botToken, "getMe");
    if (!me.ok || !me.result) {
      return NextResponse.json(
        { error: `Telegram token validation failed: ${me.description || "Invalid token"}` },
        { status: 400 }
      );
    }

    botUsername = normalizeBotUsername(me.result.username) || botUsername;

    await admin.from("admin_settings").upsert(
      {
        setting_key: "telegram_secrets",
        setting_value: {
          bot_token: encryptSecret(botToken),
          webhook_secret: encryptSecret(webhookSecret),
        },
        is_secret: true,
        updated_by: userId,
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
          webhook_url: webhookUrl,
          last_webhook_activity: currentCfg.lastWebhookActivity,
        },
        is_secret: false,
        updated_by: userId,
      },
      { onConflict: "setting_key" }
    );

    await writeAuditLog({
      userId,
      actorId: userId,
      action: "admin.telegram_saved",
      metadata: { botUsername, webhookUrl },
    });

    return NextResponse.json({
      success: true,
      botUsername,
      webhookUrl,
      hasWebhookSecret: true,
    });
  }

  if (action === "test") {
    if (!currentCfg.botToken) {
      return NextResponse.json({ error: "Telegram bot token is not saved yet." }, { status: 400 });
    }
    const [me, info] = await Promise.all([
      callTelegramApi<{ username: string; id: number; first_name?: string }>(
        currentCfg.botToken,
        "getMe"
      ),
      getTelegramWebhookInfo(currentCfg.botToken),
    ]);
    if (!me.ok) {
      return NextResponse.json({ error: me.description || "Connection test failed" }, { status: 400 });
    }
    return NextResponse.json({
      success: true,
      bot: me.result,
      webhookInfo: info.ok ? info.result : null,
    });
  }

  if (action === "webhook_info") {
    if (!currentCfg.botToken) {
      return NextResponse.json({ error: "Telegram bot token is not saved yet." }, { status: 400 });
    }
    const info = await getTelegramWebhookInfo(currentCfg.botToken);
    if (!info.ok) {
      return NextResponse.json(
        { error: info.description || "Failed to retrieve Telegram webhook info" },
        { status: 400 }
      );
    }
    return NextResponse.json({
      success: true,
      webhookInfo: info.result,
      expectedWebhookUrl: currentCfg.webhookUrl || defaultWebhookUrl,
    });
  }

  if (action === "register_webhook") {
    if (!currentCfg.botToken) {
      return NextResponse.json({ error: "Save Telegram Bot Token first." }, { status: 400 });
    }
    const webhookUrl =
      String(body.webhook_url || "").trim() || currentCfg.webhookUrl || defaultWebhookUrl;
    const secret =
      String(body.webhook_secret || "").trim() ||
      currentCfg.webhookSecret ||
      generateSecureToken(24);

    if (!webhookUrl.startsWith("https://")) {
      return NextResponse.json(
        {
          error:
            "Telegram requires an HTTPS webhook URL. Set NEXT_PUBLIC_APP_URL (or Webhook URL) to your deployed HTTPS URL.",
        },
        { status: 400 }
      );
    }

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

    // Persist the exact webhook secret used in setWebhook so incoming updates verify cleanly
    await admin.from("admin_settings").upsert(
      {
        setting_key: "telegram_secrets",
        setting_value: {
          bot_token: encryptSecret(currentCfg.botToken),
          webhook_secret: encryptSecret(secret),
        },
        is_secret: true,
        updated_by: userId,
      },
      { onConflict: "setting_key" }
    );

    await admin.from("admin_settings").upsert(
      {
        setting_key: "telegram_config",
        setting_value: {
          enabled: true,
          bot_username: currentCfg.botUsername,
          webhook_configured: true,
          webhook_url: webhookUrl,
          last_webhook_activity: currentCfg.lastWebhookActivity,
        },
        is_secret: false,
        updated_by: userId,
      },
      { onConflict: "setting_key" }
    );

    const info = await getTelegramWebhookInfo(currentCfg.botToken);

    await writeAuditLog({
      userId,
      actorId: userId,
      action: "admin.telegram_webhook_registered",
      metadata: { webhookUrl },
    });

    return NextResponse.json({
      success: true,
      webhookUrl,
      webhookInfo: info.ok ? info.result : null,
    });
  }

  if (action === "test_message") {
    if (!currentCfg.botToken) {
      return NextResponse.json({ error: "Save Telegram Bot Token first." }, { status: 400 });
    }

    let targetChatId = String(body.test_chat_id || body.chat_id || "").trim();
    if (!targetChatId) {
      const { data: firstConn } = await admin
        .from("telegram_connections")
        .select("telegram_chat_id")
        .eq("connected", true)
        .not("telegram_chat_id", "is", null)
        .limit(1)
        .maybeSingle();
      targetChatId = firstConn?.telegram_chat_id || "";
    }

    if (!targetChatId) {
      return NextResponse.json(
        {
          error:
            "Enter a target Telegram Chat ID or connect at least one user account before sending a test message.",
        },
        { status: 400 }
      );
    }

    const customText = String(body.message || "").trim();
    const messageText =
      customText ||
      "✅ <b>BENZWELL AI Superadmin Test</b>\n\nTelegram Bot delivery and formatting are operational.";

    const sent = await sendTelegramMessageWithRetry(
      currentCfg.botToken,
      targetChatId,
      messageText,
      "HTML"
    );

    if (!sent.ok) {
      return NextResponse.json(
        { error: sent.description || "Failed to send Telegram test message" },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      chatId: targetChatId,
      messageId: sent.result?.message_id ?? null,
    });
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
          webhook_url: null,
          last_webhook_activity: null,
        },
        is_secret: false,
        updated_by: userId,
      },
      { onConflict: "setting_key" }
    );
    await admin.from("admin_settings").delete().eq("setting_key", "telegram_secrets");

    return NextResponse.json({ success: true });
  }

  return NextResponse.json({ error: "Invalid Telegram admin action" }, { status: 400 });
}
