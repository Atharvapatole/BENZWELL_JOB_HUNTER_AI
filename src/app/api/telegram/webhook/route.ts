import { NextResponse } from "next/server";
import { hashToken, timingSafeEqualStr } from "@/lib/crypto";
import { getSupabaseAdminClient, writeAuditLog } from "@/lib/supabase/admin";
import {
  buildDailyReportForUser,
  getTelegramConfig,
  sendTelegramMessage,
} from "@/lib/telegram/service";

interface TelegramUpdate {
  message?: {
    message_id: number;
    from?: {
      id: number;
      username?: string;
      first_name?: string;
    };
    chat: {
      id: number;
    };
    text?: string;
  };
}

export async function POST(request: Request) {
  try {
    const cfg = await getTelegramConfig();
    if (!cfg.botToken) {
      return NextResponse.json({ error: "Telegram bot not configured" }, { status: 503 });
    }

    // Validate webhook secret header if configured
    if (cfg.webhookSecret) {
      const incomingSecret = request.headers.get("x-telegram-bot-api-secret-token") || "";
      if (!incomingSecret || !timingSafeEqualStr(incomingSecret, cfg.webhookSecret)) {
        return NextResponse.json({ error: "Invalid webhook secret" }, { status: 401 });
      }
    }

    const admin = getSupabaseAdminClient();
    if (!admin) {
      return NextResponse.json({ error: "Supabase admin unavailable" }, { status: 503 });
    }

    // Record last webhook activity
    await admin
      .from("admin_settings")
      .upsert(
        {
          setting_key: "telegram_config",
          setting_value: {
            enabled: cfg.enabled,
            bot_username: cfg.botUsername,
            webhook_configured: true,
            last_webhook_activity: new Date().toISOString(),
          },
          is_secret: false,
        },
        { onConflict: "setting_key" }
      );

    const update = (await request.json()) as TelegramUpdate;
    const msg = update.message;
    if (!msg || !msg.text) {
      return NextResponse.json({ ok: true });
    }

    const chatId = String(msg.chat.id);
    const text = msg.text.trim();
    const [rawCommand, ...args] = text.split(/\s+/);
    const command = rawCommand.toLowerCase().split("@")[0];

    // 1. Handle /start <CONNECT_TOKEN>
    if (command === "/start") {
      const token = args[0]?.trim();
      if (!token) {
        await sendTelegramMessage(
          chatId,
          "Welcome to BENZWELL AI!\n\nTo connect your account, open your BENZWELL AI Dashboard -> Telegram Notifications -> Connect Telegram and scan the QR code or click Continue Using Telegram."
        );
        return NextResponse.json({ ok: true });
      }

      const tokenHash = hashToken(token);
      const { data: tokenRow } = await admin
        .from("telegram_link_tokens")
        .select("*")
        .eq("token_hash", tokenHash)
        .is("used_at", null)
        .gt("expires_at", new Date().toISOString())
        .maybeSingle();

      if (!tokenRow) {
        await sendTelegramMessage(
          chatId,
          "This BENZWELL AI connection link is invalid or expired. Please generate a fresh QR code from your dashboard."
        );
        return NextResponse.json({ ok: true });
      }

      // Single-use atomic mark
      const { data: consumed } = await admin
        .from("telegram_link_tokens")
        .update({ used_at: new Date().toISOString() })
        .eq("id", tokenRow.id)
        .is("used_at", null)
        .select("id")
        .maybeSingle();

      if (!consumed) {
        await sendTelegramMessage(chatId, "This connection token has already been used.");
        return NextResponse.json({ ok: true });
      }

      await admin
        .from("telegram_connections")
        .upsert(
          {
            user_id: tokenRow.user_id,
            telegram_chat_id: chatId,
            telegram_username: msg.from?.username || null,
            telegram_first_name: msg.from?.first_name || null,
            connected: true,
            connected_at: new Date().toISOString(),
            disconnected_at: null,
          },
          { onConflict: "user_id" }
        );

      const welcomeText =
        "Welcome to BENZWELL AI!\n\nYour Telegram account has been successfully connected.\n\nYour AI Job Hunter is ready to send daily job reports.\n\nAvailable commands:\n/status /report /jobs /applications /pause /resume /help";

      await sendTelegramMessage(chatId, welcomeText);

      await admin.from("telegram_reports").insert({
        user_id: tokenRow.user_id,
        report_type: "welcome",
        report_content: welcomeText,
        delivery_status: "sent",
        sent_at: new Date().toISOString(),
      });

      await writeAuditLog({
        userId: tokenRow.user_id,
        action: "telegram.connected",
        resourceType: "telegram_connection",
        metadata: { telegramUsername: msg.from?.username || null },
      });

      return NextResponse.json({ ok: true });
    }

    // Resolve authenticated BENZWELL user from chatId
    const { data: conn } = await admin
      .from("telegram_connections")
      .select("user_id, connected")
      .eq("telegram_chat_id", chatId)
      .eq("connected", true)
      .maybeSingle();

    if (!conn) {
      await sendTelegramMessage(
        chatId,
        "Your Telegram is not linked to a BENZWELL AI account yet. Please connect from Dashboard -> Telegram Notifications."
      );
      return NextResponse.json({ ok: true });
    }

    const userId = conn.user_id;

    if (command === "/help") {
      await sendTelegramMessage(
        chatId,
        [
          "BENZWELL AI Commands:",
          "/status — View your AI Job Hunter status",
          "/report — Receive your latest real job report",
          "/jobs — View top 5 matched opportunities",
          "/applications — View recent application statuses",
          "/pause — Pause automatic job hunting",
          "/resume — Resume automatic job hunting",
          "/help — Show this help menu",
        ].join("\n")
      );
    } else if (command === "/status") {
      const [{ data: prefs }, { count: matchCount }, { count: appCount }] = await Promise.all([
        admin.from("job_preferences").select("*").eq("user_id", userId).single(),
        admin.from("job_matches").select("*", { count: "exact", head: true }).eq("user_id", userId),
        admin.from("applications").select("*", { count: "exact", head: true }).eq("user_id", userId),
      ]);
      await sendTelegramMessage(
        chatId,
        [
          "BENZWELL AI — AGENT STATUS",
          `• Agent Active: ${prefs?.agent_active ? "YES (Running)" : "PAUSED"}`,
          `• Auto Search: ${prefs?.auto_search_enabled ? "ON" : "OFF"}`,
          `• Auto Prepare: ${prefs?.auto_prepare_enabled ? "ON" : "OFF"}`,
          `• Auto Apply: ${prefs?.auto_apply_enabled ? "ON" : "OFF (Approval Required)"}`,
          `• Daily Limit: ${prefs?.daily_application_limit ?? 10}/day`,
          `• Total Matched Jobs: ${matchCount ?? 0}`,
          `• Tracked Applications: ${appCount ?? 0}`,
        ].join("\n")
      );
    } else if (command === "/report") {
      const report = await buildDailyReportForUser(userId);
      await sendTelegramMessage(chatId, report);
      await admin.from("telegram_reports").insert({
        user_id: userId,
        report_type: "command",
        report_content: report,
        delivery_status: "sent",
        sent_at: new Date().toISOString(),
      });
    } else if (command === "/jobs") {
      const { data: topJobs } = await admin
        .from("job_matches")
        .select("match_score, is_dream_company, job:jobs(title, company, location)")
        .eq("user_id", userId)
        .order("match_score", { ascending: false })
        .limit(5);

      if (!topJobs || topJobs.length === 0) {
        await sendTelegramMessage(chatId, "No matched jobs yet. Trigger a scan from your BENZWELL AI dashboard.");
      } else {
        const lines = ["TOP MATCHED JOBS:"];
        topJobs.forEach((m, i) => {
          const j = m.job as { title?: string; company?: string; location?: string } | null;
          lines.push(
            `${i + 1}. ${j?.title || "Role"} at ${j?.company || "Company"} (${m.match_score}% match${
              m.is_dream_company ? " ★ Dream" : ""
            }) — ${j?.location || "Remote"}`
          );
        });
        await sendTelegramMessage(chatId, lines.join("\n"));
      }
    } else if (command === "/applications") {
      const { data: apps } = await admin
        .from("applications")
        .select("application_status, updated_at, job:jobs(title, company)")
        .eq("user_id", userId)
        .order("updated_at", { ascending: false })
        .limit(6);

      if (!apps || apps.length === 0) {
        await sendTelegramMessage(chatId, "No applications prepared or submitted yet.");
      } else {
        const lines = ["RECENT APPLICATIONS:"];
        apps.forEach((a, i) => {
          const j = a.job as { title?: string; company?: string } | null;
          lines.push(`${i + 1}. ${j?.company || "Company"} — ${j?.title || "Role"} [${a.application_status}]`);
        });
        await sendTelegramMessage(chatId, lines.join("\n"));
      }
    } else if (command === "/pause") {
      await admin.from("job_preferences").update({ agent_active: false }).eq("user_id", userId);
      await sendTelegramMessage(chatId, "Your AI Job Hunter has been PAUSED. Send /resume anytime to reactivate.");
    } else if (command === "/resume") {
      await admin.from("job_preferences").update({ agent_active: true }).eq("user_id", userId);
      await sendTelegramMessage(chatId, "Your AI Job Hunter has been RESUMED and will run on schedule.");
    } else {
      await sendTelegramMessage(chatId, "Unknown command. Send /help to see available BENZWELL AI commands.");
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Webhook error" },
      { status: 500 }
    );
  }
}
