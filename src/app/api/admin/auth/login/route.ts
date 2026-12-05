import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient, writeAuditLog } from "@/lib/supabase/admin";
import { checkRateLimit } from "@/lib/rate-limit";
import { isSupabaseConfigured } from "@/lib/env";

const adminLoginSchema = z.object({
  email: z.string().trim().email("Valid administrator email is required").toLowerCase(),
  password: z.string().min(1, "Password is required"),
});

export async function POST(request: Request) {
  try {
    if (!isSupabaseConfigured()) {
      return NextResponse.json(
        { error: "Setup Required: Supabase credentials are not configured." },
        { status: 503 }
      );
    }

    const ip = request.headers.get("x-forwarded-for") || "local";
    const rl = checkRateLimit(`admin-login:${ip}`, 15, 15 * 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many administrator login attempts. Please wait a few minutes." },
        { status: 429 }
      );
    }

    const body = await request.json();
    const parsed = adminLoginSchema.safeParse(body);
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
        { error: "Invalid administrator email or password." },
        { status: 401 }
      );
    }

    const admin = getSupabaseAdminClient();
    const { data: profile } = admin
      ? await admin
          .from("profiles")
          .select("role, account_status")
          .eq("id", data.user.id)
          .single()
      : await supabase
          .from("profiles")
          .select("role, account_status")
          .eq("id", data.user.id)
          .single();

    if (!profile || profile.role !== "superadmin") {
      await supabase.auth.signOut();
      await writeAuditLog({
        userId: data.user.id,
        action: "admin.login_denied_non_superadmin",
        resourceType: "profile",
        resourceId: data.user.id,
        metadata: { email: parsed.data.email },
      });
      return NextResponse.json(
        { error: "Access denied: This account does not have Superadmin privileges." },
        { status: 403 }
      );
    }

    if (profile.account_status !== "active") {
      await supabase.auth.signOut();
      return NextResponse.json(
        { error: "This administrator account is suspended." },
        { status: 403 }
      );
    }

    if (admin) {
      await admin
        .from("profiles")
        .update({ last_active_at: new Date().toISOString() })
        .eq("id", data.user.id);

      await writeAuditLog({
        userId: data.user.id,
        actorId: data.user.id,
        action: "admin.logged_in",
        resourceType: "profile",
        resourceId: data.user.id,
      });
    }

    return NextResponse.json({
      success: true,
      redirectTo: "/admin",
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Administrator login failed" },
      { status: 500 }
    );
  }
}
