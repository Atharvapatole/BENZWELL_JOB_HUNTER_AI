import { NextResponse } from "next/server";
import { requireSuperadmin } from "@/lib/auth/admin-guard";
import { writeAuditLog } from "@/lib/supabase/admin";
import {
  loadProviderConfigs,
  loadRoutingConfig,
  refreshAllProviderCatalogs,
  refreshProviderCatalog,
} from "@/lib/ai/router";
import { DEFAULT_TASK_PREFERENCES } from "@/lib/ai/types";
import { getMemoryCachedModels } from "@/lib/ai/discovery";
import type { AiProviderName } from "@/types/database";

export async function GET() {
  const guard = await requireSuperadmin();
  if (!guard.ok) return guard.response;
  const { admin } = guard;

  const routingConfig = await loadRoutingConfig();

  let models: unknown[] = [];
  let taskPreferences = Object.values(DEFAULT_TASK_PREFERENCES);
  let migrationMissing = false;

  try {
    const [{ data: dbModels, error: modErr }, { data: dbTasks, error: taskErr }] =
      await Promise.all([
        admin
          .from("ai_models")
          .select("*")
          .order("provider", { ascending: true })
          .order("pricing_type", { ascending: true })
          .order("context_length", { ascending: false }),
        admin.from("ai_task_preferences").select("*").order("task_key", { ascending: true }),
      ]);

    if (modErr || taskErr) {
      migrationMissing = true;
    } else {
      models = dbModels || [];
      if (dbTasks && dbTasks.length > 0) {
        taskPreferences = dbTasks;
      }
    }
  } catch {
    migrationMissing = true;
  }

  if (models.length === 0) {
    models = getMemoryCachedModels();
  }

  return NextResponse.json({
    models,
    taskPreferences,
    routingConfig,
    migrationMissing,
  });
}

export async function POST(request: Request) {
  const guard = await requireSuperadmin();
  if (!guard.ok) return guard.response;
  const { admin, userId } = guard;

  const body = await request.json();
  const action = String(body.action || "");

  if (action === "refresh") {
    const provider = String(body.provider || "all");
    const configs = await loadProviderConfigs();

    if (provider === "all") {
      const results = await refreshAllProviderCatalogs(configs);
      await writeAuditLog({
        userId,
        actorId: userId,
        action: "admin.ai_models_refreshed.all",
        metadata: {
          results: results.map((r) => ({
            provider: r.provider,
            ok: r.ok,
            availableCount: r.availableCount,
            freeCount: r.freeCount,
            error: r.error ?? null,
          })),
        },
      });
      return NextResponse.json({ success: true, results });
    }

    if (!["openrouter", "groq", "gemini"].includes(provider)) {
      return NextResponse.json({ error: "Invalid provider" }, { status: 400 });
    }

    const res = await refreshProviderCatalog(provider as AiProviderName, configs);
    await writeAuditLog({
      userId,
      actorId: userId,
      action: `admin.ai_models_refreshed.${provider}`,
      metadata: {
        ok: res.ok,
        availableCount: res.availableCount,
        freeCount: res.freeCount,
        error: res.error ?? null,
      },
    });
    return NextResponse.json({ success: res.ok, result: res, error: res.error ?? null });
  }

  if (action === "toggle_model") {
    const provider = String(body.provider || "");
    const modelId = String(body.model_id || "");
    const enabled = Boolean(body.enabled);
    if (!provider || !modelId) {
      return NextResponse.json({ error: "provider and model_id are required" }, { status: 400 });
    }

    const { error } = await admin
      .from("ai_models")
      .update({ enabled })
      .eq("provider", provider)
      .eq("model_id", modelId);

    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ success: true });
  }

  if (action === "reset_cooldown") {
    const provider = String(body.provider || "");
    const modelId = String(body.model_id || "");
    const { error } = await admin
      .from("ai_models")
      .update({
        availability_status: "available",
        cooldown_until: null,
        consecutive_failures: 0,
        last_error: null,
      })
      .eq("provider", provider)
      .eq("model_id", modelId);

    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ success: true });
  }

  if (action === "save_routing_config") {
    const nextCfg = {
      free_mode: body.free_mode !== false,
      cooldown_minutes: Math.max(1, Number(body.cooldown_minutes) || 15),
      auto_refresh_hours: Math.max(1, Number(body.auto_refresh_hours) || 6),
      max_consecutive_failures: Math.max(1, Number(body.max_consecutive_failures) || 3),
    };

    const { error } = await admin.from("admin_settings").upsert(
      {
        setting_key: "ai_routing_config",
        setting_value: nextCfg,
        is_secret: false,
        updated_by: userId,
      },
      { onConflict: "setting_key" }
    );
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });

    await writeAuditLog({
      userId,
      actorId: userId,
      action: "admin.ai_routing_config_updated",
      metadata: nextCfg,
    });
    return NextResponse.json({ success: true, routingConfig: nextCfg });
  }

  if (action === "save_task_preference") {
    const taskKey = String(body.task_key || "");
    const preferredProvider = body.preferred_provider ? String(body.preferred_provider) : null;
    const preferredModelId = body.preferred_model_id ? String(body.preferred_model_id) : null;

    // Enforce FREE MODE safety on manual task preferences too
    const routingCfg = await loadRoutingConfig();
    if (routingCfg.free_mode && preferredModelId) {
      const { data: mod } = await admin
        .from("ai_models")
        .select("pricing_type")
        .eq("model_id", preferredModelId)
        .maybeSingle();

      if (mod && mod.pricing_type !== "free" && mod.pricing_type !== "free_tier") {
        return NextResponse.json(
          {
            error: `FREE MODE is enabled: "${preferredModelId}" is a paid/dynamic model and cannot be selected.`,
          },
          { status: 400 }
        );
      }
    }

    const { error } = await admin
      .from("ai_task_preferences")
      .update({
        selection_strategy: String(body.selection_strategy || "instruction_following"),
        preferred_provider: preferredProvider,
        preferred_model_id: preferredModelId,
        require_json: Boolean(body.require_json),
        min_context_length: Number(body.min_context_length) || 4096,
      })
      .eq("task_key", taskKey);

    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ success: true });
  }

  return NextResponse.json({ error: "Unknown models action" }, { status: 400 });
}
