import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export async function requireSuperadmin() {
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

  let actorUserId: string | null = null;
  try {
    const supabase = await createSupabaseServerClient();
    if (supabase) {
      const { data } = await supabase.auth.getUser();
      actorUserId = data.user?.id ?? null;
    }
  } catch {
    actorUserId = null;
  }

  return { ok: true as const, userId: actorUserId, admin };
}
