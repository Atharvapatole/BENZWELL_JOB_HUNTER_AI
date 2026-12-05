import type { SupabaseClient, User } from "@supabase/supabase-js";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * Guarantees that `public.profiles` (and dependent default rows) exist for an
 * authenticated Supabase Auth user before inserting into tables like `resumes`
 * or `job_preferences` that reference `public.profiles(id)`.
 *
 * This prevents foreign-key violations (`resumes_user_id_fkey`) when an auth
 * user existed prior to running the schema trigger or registered without trigger execution.
 */
export async function ensureUserProfileExists(
  user: User,
  userClient?: SupabaseClient
): Promise<void> {
  const admin = getSupabaseAdminClient();
  const client = admin ?? userClient;
  if (!client) return;

  const fullName =
    typeof user.user_metadata?.full_name === "string"
      ? user.user_metadata.full_name
      : "";
  const mobile =
    typeof user.user_metadata?.mobile === "string"
      ? user.user_metadata.mobile
      : "";

  const { data: existing } = await client
    .from("profiles")
    .select("id")
    .eq("id", user.id)
    .maybeSingle();

  if (!existing) {
    await client.from("profiles").insert({
      id: user.id,
      full_name: fullName,
      email: user.email || "",
      mobile,
      role: "user",
      account_status: "active",
      automation_suspended: false,
    });
  }

  // Ensure default 1:1 user rows exist safely without overwriting existing data
  await Promise.all([
    client.from("job_preferences").upsert({ user_id: user.id }, { onConflict: "user_id", ignoreDuplicates: true }),
    client.from("notification_preferences").upsert({ user_id: user.id }, { onConflict: "user_id", ignoreDuplicates: true }),
    client.from("telegram_connections").upsert({ user_id: user.id, connected: false }, { onConflict: "user_id", ignoreDuplicates: true }),
  ]);
}
