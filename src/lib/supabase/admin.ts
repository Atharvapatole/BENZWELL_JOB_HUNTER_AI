import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getServerEnv, isSupabaseAdminConfigured } from "@/lib/env";

let adminClientInstance: SupabaseClient | null = null;

/**
 * Returns a Supabase client authenticated with SUPABASE_SERVICE_ROLE_KEY.
 * Strictly server-only. Never import this file in client components.
 */
export function getSupabaseAdminClient(): SupabaseClient | null {
  if (typeof window !== "undefined") {
    throw new Error("getSupabaseAdminClient() must never run in the browser.");
  }
  if (!isSupabaseAdminConfigured()) {
    return null;
  }
  if (adminClientInstance) {
    return adminClientInstance;
  }
  const env = getServerEnv();
  adminClientInstance = createClient(
    env.NEXT_PUBLIC_SUPABASE_URL!,
    env.SUPABASE_SERVICE_ROLE_KEY!,
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    }
  );
  return adminClientInstance;
}

export async function writeAuditLog(params: {
  userId?: string | null;
  actorId?: string | null;
  action: string;
  resourceType?: string;
  resourceId?: string;
  metadata?: Record<string, unknown>;
}) {
  const admin = getSupabaseAdminClient();
  if (!admin) return;
  try {
    await admin.from("audit_logs").insert({
      user_id: params.userId ?? null,
      actor_id: params.actorId ?? params.userId ?? null,
      action: params.action,
      resource_type: params.resourceType ?? null,
      resource_id: params.resourceId ?? null,
      metadata: params.metadata ?? {},
    });
  } catch {
    // Non-blocking audit logging
  }
}
