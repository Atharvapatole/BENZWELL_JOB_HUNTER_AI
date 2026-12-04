import { NextResponse } from "next/server";
import { requireSuperadmin } from "@/lib/auth/admin-guard";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { writeAuditLog } from "@/lib/supabase/admin";

export async function POST(request: Request) {
  const guard = await requireSuperadmin();
  if (!guard.ok) return guard.response;
  const { admin, user } = guard;

  const body = await request.json();
  const section = String(body.section || "");

  if (section === "ai_provider") {
    const provider = String(body.provider || "");
    if (!["groq", "gemini", "openrouter"].includes(provider)) {
      return NextResponse.json({ error: "Invalid AI provider" }, { status: 400 });
    }

    await admin
      .from("provider_health")
      .update({
        enabled: Boolean(body.enabled),
        priority: Number(body.priority) || 1,
        default_model: String(body.default_model || ""),
        daily_request_limit: Number(body.daily_request_limit) || 500,
      })
      .eq("provider", provider);

    if (typeof body.api_key === "string" && body.api_key.trim().length > 0) {
      const { data: existingRow } = await admin
        .from("admin_settings")
        .select("setting_value")
        .eq("setting_key", "ai_provider_keys")
        .maybeSingle();

      const current = (existingRow?.setting_value as Record<string, string> | undefined) || {};
      current[provider] = encryptSecret(body.api_key.trim());

      await admin.from("admin_settings").upsert(
        {
          setting_key: "ai_provider_keys",
          setting_value: current,
          is_secret: true,
          updated_by: user.id,
        },
        { onConflict: "setting_key" }
      );
    }

    await writeAuditLog({
      userId: user.id,
      actorId: user.id,
      action: `admin.ai_provider_updated.${provider}`,
    });

    return NextResponse.json({ success: true });
  }

  if (section === "global_automation") {
    const { error } = await admin.from("admin_settings").upsert(
      {
        setting_key: "global_automation",
        setting_value: body.settings || {},
        is_secret: false,
        updated_by: user.id,
      },
      { onConflict: "setting_key" }
    );
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });

    await writeAuditLog({
      userId: user.id,
      actorId: user.id,
      action: "admin.global_automation_updated",
      metadata: body.settings || {},
    });

    return NextResponse.json({ success: true });
  }

  if (section === "job_source") {
    const sourceKey = String(body.source_key || "");
    const updates: Record<string, unknown> = {
      enabled: Boolean(body.enabled),
      rate_limit_per_min: Number(body.rate_limit_per_min) || 20,
      max_jobs_per_run: Number(body.max_jobs_per_run) || 30,
    };

    if (body.config && typeof body.config === "object") {
      updates.config = body.config;
    }

    const { error } = await admin
      .from("job_source_configs")
      .update(updates)
      .eq("source_key", sourceKey);

    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ success: true });
  }

  // Validate encryption round-trip if requested
  if (section === "verify_encryption") {
    const sample = encryptSecret("ok");
    const out = decryptSecret(sample);
    return NextResponse.json({ success: out === "ok" });
  }

  return NextResponse.json({ error: "Unknown settings section" }, { status: 400 });
}
