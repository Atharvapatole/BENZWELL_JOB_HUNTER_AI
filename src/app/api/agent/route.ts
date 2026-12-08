import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient, writeAuditLog } from "@/lib/supabase/admin";
import {
  loadCareerWorkspaceSnapshot,
  processCareerAssistantQuery,
} from "@/lib/interview/career-assistant";
import { loadSuperadminInterviewConfig } from "@/lib/interview/types";
import { runJobDiscoveryForUser } from "@/lib/jobs/discovery";
import type { CareerAgentMessage } from "@/types/database";

const postSchema = z.object({
  action: z.enum(["chat", "scan_jobs", "save_visual_prefs"]).default("chat"),
  message: z.string().trim().max(3000).optional(),
  language: z.string().trim().max(24).optional(),
  avatar_quality: z.enum(["high", "balanced", "performance"]).optional(),
  prefer_2d_fallback: z.boolean().optional(),
  avatar_model_url: z.string().trim().max(500).nullable().optional(),
});

export async function GET() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const admin = getSupabaseAdminClient();
  const db = admin ?? supabase;

  const [snapshot, adminConfig, { data: settings }, { data: convRows }, { data: sessions }] =
    await Promise.all([
      loadCareerWorkspaceSnapshot({ admin: db, userId: user.id }),
      loadSuperadminInterviewConfig(admin),
      db.from("interview_settings").select("*").eq("user_id", user.id).maybeSingle(),
      db
        .from("career_agent_conversations")
        .select("*")
        .eq("user_id", user.id)
        .order("updated_at", { ascending: false })
        .limit(1),
      db
        .from("interview_sessions")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(15),
    ]);

  const activeConv = convRows?.[0] || null;
  const messages = Array.isArray(activeConv?.messages)
    ? (activeConv.messages as CareerAgentMessage[])
    : [];

  return NextResponse.json({
    snapshot,
    adminConfig,
    settings: settings || null,
    conversationId: activeConv?.id ?? null,
    messages,
    sessions: sessions || [],
  });
}

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const parsed = postSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const admin = getSupabaseAdminClient();
  const db = admin ?? supabase;

  if (parsed.data.action === "save_visual_prefs") {
    const updates: Record<string, unknown> = {
      user_id: user.id,
      updated_at: new Date().toISOString(),
    };
    if (parsed.data.avatar_quality) updates.avatar_quality = parsed.data.avatar_quality;
    if (typeof parsed.data.prefer_2d_fallback === "boolean") {
      updates.prefer_2d_fallback = parsed.data.prefer_2d_fallback;
    }
    if (parsed.data.avatar_model_url !== undefined) {
      updates.avatar_model_url = parsed.data.avatar_model_url || null;
    }
    const { data, error } = await db
      .from("interview_settings")
      .upsert(updates, { onConflict: "user_id" })
      .select("*")
      .maybeSingle();
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ success: true, settings: data });
  }

  if (parsed.data.action === "scan_jobs") {
    try {
      const scanSummary = await runJobDiscoveryForUser(user.id);
      const snapshot = await loadCareerWorkspaceSnapshot({ admin: db, userId: user.id });
      const scanMsg: CareerAgentMessage = {
        id: `agent-scan-${Date.now()}`,
        role: "assistant",
        text: `Job scan finished! I discovered ${scanSummary.discoveredCount} role(s) and found ${scanSummary.relevantCount} qualifying matches (${scanSummary.excellentCount} at 80%+ fit). Ask me about your strongest matching jobs anytime.`,
        mood: scanSummary.relevantCount > 0 ? "success" : "neutral",
        intent: "scan_completed",
        suggestedFollowups: ["What are my strongest matching jobs?", "Which companies are hiring?"],
        recommendedAction: "open_jobs",
        timestamp: new Date().toISOString(),
      };
      return NextResponse.json({
        success: true,
        scanSummary,
        snapshot,
        assistantMessage: scanMsg,
      });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : "Job discovery scan failed" },
        { status: 400 }
      );
    }
  }

  const userMessageText = (parsed.data.message || "").trim();
  if (!userMessageText) {
    return NextResponse.json({ error: "Message is required." }, { status: 400 });
  }

  // Load existing conversation cleanly
  const { data: existingConv } = await db
    .from("career_agent_conversations")
    .select("*")
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const existingMsgs = Array.isArray(existingConv?.messages)
    ? ([...existingConv.messages] as CareerAgentMessage[])
    : [];

  const userTurn: CareerAgentMessage = {
    id: `user-${Date.now()}`,
    role: "user",
    text: userMessageText,
    timestamp: new Date().toISOString(),
  };

  const result = await processCareerAssistantQuery({
    admin: db,
    userId: user.id,
    message: userMessageText,
    language: parsed.data.language || "en",
    history: existingMsgs,
  });

  const updatedMessages = [...existingMsgs, userTurn, result.assistantMessage].slice(-50);

  let savedConvId = existingConv?.id ?? null;
  if (savedConvId) {
    await db
      .from("career_agent_conversations")
      .update({
        messages: updatedMessages,
        updated_at: new Date().toISOString(),
      })
      .eq("id", savedConvId)
      .eq("user_id", user.id);
  } else {
    const { data: created } = await db
      .from("career_agent_conversations")
      .insert({
        user_id: user.id,
        title: "3D AI Career Companion Session",
        messages: updatedMessages,
      })
      .select("id")
      .maybeSingle();
    savedConvId = created?.id ?? null;
  }

  await writeAuditLog({
    userId: user.id,
    action: "career_agent.turn",
    resourceType: "career_agent_conversation",
    resourceId: savedConvId || undefined,
    metadata: { intent: result.assistantMessage.intent, usedAi: result.usedAi },
  });

  return NextResponse.json({
    success: true,
    conversationId: savedConvId,
    messages: updatedMessages,
    assistantMessage: result.assistantMessage,
    snapshot: result.snapshot,
    usedAi: result.usedAi,
    providerError: result.providerError ?? null,
  });
}

export async function DELETE() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await supabase.from("career_agent_conversations").delete().eq("user_id", user.id);

  await writeAuditLog({
    userId: user.id,
    action: "career_agent.history_cleared",
    resourceType: "career_agent_conversation",
    metadata: {},
  });

  return NextResponse.json({ success: true });
}
