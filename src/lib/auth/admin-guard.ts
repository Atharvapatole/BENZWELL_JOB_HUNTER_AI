import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export async function requireSuperadmin() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { ok: false as const, response: NextResponse.json({ error: "Supabase not configured" }, { status: 503 }) };
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false as const, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }

  const admin = getSupabaseAdminClient();
  if (!admin) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: "SUPABASE_SERVICE_ROLE_KEY is required for Superadmin APIs." },
        { status: 503 }
      ),
    };
  }

  const { data: profile } = await admin
    .from("profiles")
    .select("id, email, role, account_status")
    .eq("id", user.id)
    .single();

  if (!profile || profile.role !== "superadmin" || profile.account_status !== "active") {
    return {
      ok: false as const,
      response: NextResponse.json({ error: "Forbidden: Superadmin access required." }, { status: 403 }),
    };
  }

  return { ok: true as const, user, profile, admin };
}
