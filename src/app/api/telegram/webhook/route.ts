import { NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  type TelegramUpdate,
  getTelegramConfig,
  processTelegramWebhookUpdate,
  recordTelegramWebhookActivity,
  verifyTelegramWebhookSecret,
} from "@/lib/telegram/service";

export async function POST(request: Request) {
  const admin = getSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Database admin client not configured" }, { status: 503 });
  }

  const cfg = await getTelegramConfig(admin);
  const secretCheck = verifyTelegramWebhookSecret(
    request.headers.get("x-telegram-bot-api-secret-token"),
    cfg.webhookSecret
  );
  if (!secretCheck.ok) {
    return NextResponse.json({ error: secretCheck.reason }, { status: secretCheck.status });
  }

  if (!cfg.botToken || !cfg.enabled) {
    return NextResponse.json(
      { error: "Telegram bot is not configured or disabled" },
      { status: 503 }
    );
  }

  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    return NextResponse.json({ error: "Malformed JSON webhook update" }, { status: 400 });
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return NextResponse.json({ error: "Malformed Telegram update payload" }, { status: 400 });
  }

  const update = parsed as TelegramUpdate;

  // Record latest webhook ping timestamp non-blockingly
  await recordTelegramWebhookActivity(admin).catch(() => undefined);

  const result = await processTelegramWebhookUpdate({
    admin,
    botToken: cfg.botToken,
    update,
  });

  return NextResponse.json({ ok: true, action: result.action });
}
