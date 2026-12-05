import { isSupabaseAdminConfigured } from "@/lib/env";
import { SuperadminConsole } from "@/components/admin/superadmin-console";
import { SetupRequiredBanner } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

export default function AdminPage() {
  if (!isSupabaseAdminConfigured()) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="max-w-lg w-full">
          <SetupRequiredBanner
            title="Supabase Admin Credentials Required"
            description="Configure NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in your environment variables to enable the Superadmin Control Plane."
            missingVars={[
              "NEXT_PUBLIC_SUPABASE_URL",
              "NEXT_PUBLIC_SUPABASE_ANON_KEY",
              "SUPABASE_SERVICE_ROLE_KEY",
            ]}
          />
        </div>
      </div>
    );
  }

  return <SuperadminConsole />;
}
