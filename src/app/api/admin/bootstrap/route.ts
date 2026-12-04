import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient, writeAuditLog } from "@/lib/supabase/admin";
import { timingSafeEqualStr } from "@/lib/crypto";

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const admin = getSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY required" }, { status: 503 });
  }

  const body = await request.json();
  const secret = String(body.secret || "");
  const expectedSecret = process.env.SUPERADMIN_BOOTSTRAP_SECRET || "";
  const expectedEmail = process.env.SUPERADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase() || "";

  const emailAllowed = Boolean(expectedEmail && user.email?.toLowerCase() === expectedEmail);
  const secretAllowed = Boolean(expectedSecret && secret && timingSafeEqualStr(secret, expectedSecret));

  if (!emailAllowed && !secretAllowed) {
    return NextResponse.json(
      {
        error:
          "Invalid bootstrap credentials. Set SUPERADMIN_BOOTSTRAP_EMAIL or SUPERADMIN_BOOTSTRAP_SECRET in .env.local.",
      },
      { status: 403 }
    );
  }

  const { error } = await admin
    .from("profiles")
    .update({ role: "superadmin" })
    .eq("id", user.id);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  await writeAuditLog({
    userId: user.id,
    actorId: user.id,
    action: "superadmin.bootstrapped",
    resourceType: "profile",
    resourceId: user.id,
  });

  return NextResponse.json({ success: true });
}
