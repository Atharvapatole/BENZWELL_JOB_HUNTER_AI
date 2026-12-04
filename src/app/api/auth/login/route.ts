import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient, writeAuditLog } from "@/lib/supabase/admin";
import { checkRateLimit } from "@/lib/rate-limit";
import { isSupabaseConfigured } from "@/lib/env";

const loginSchema = z.object({
  email: z.string().trim().email("Valid email is required").toLowerCase(),
  password: z.string().min(1, "Password is required"),
});

export async function POST(request: Request) {
  try {
    if (!isSupabaseConfigured()) {
      return NextResponse.json(
        {
          error:
            "Setup Required: Supabase credentials are not configured in .env.local.",
        },
        { status: 503 }
      );
    }

    const ip = request.headers.get("x-forwarded-for") || "local";
    const rl = checkRateLimit(`login:${ip}`, 20, 15 * 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many login attempts. Please wait a few minutes." },
        { status: 429 }
      );
    }

    const body = await request.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid credentials" },
        { status: 400 }
      );
    }

    const supabase = await createSupabaseServerClient();
    if (!supabase) {
      return NextResponse.json({ error: "Supabase unavailable" }, { status: 503 });
    }

    const { data, error } = await supabase.auth.signInWithPassword({
      email: parsed.data.email,
      password: parsed.data.password,
    });

    if (error || !data.user) {
      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401 }
      );
    }

    // Check account status & onboarding state
    const { data: profile } = await supabase
      .from("profiles")
      .select("account_status, onboarding_completed, role")
      .eq("id", data.user.id)
      .single();

    if (profile?.account_status === "suspended") {
      await supabase.auth.signOut();
      return NextResponse.json(
        { error: "Your account has been suspended by an administrator." },
        { status: 403 }
      );
    }

    const admin = getSupabaseAdminClient();
    if (admin) {
      const bootstrapEmail = process.env.SUPERADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase();
      const updatePayload: Record<string, unknown> = {
        last_active_at: new Date().toISOString(),
      };
      if (bootstrapEmail && bootstrapEmail === parsed.data.email && profile?.role !== "superadmin") {
        updatePayload.role = "superadmin";
      }
      await admin.from("profiles").update(updatePayload).eq("id", data.user.id);
      await writeAuditLog({
        userId: data.user.id,
        action: "user.logged_in",
        resourceType: "profile",
        resourceId: data.user.id,
      });
    }

    return NextResponse.json({
      success: true,
      redirectTo: profile?.onboarding_completed ? "/dashboard" : "/onboarding",
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Login failed" },
      { status: 500 }
    );
  }
}
