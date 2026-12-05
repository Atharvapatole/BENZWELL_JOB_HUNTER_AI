import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { SuperadminConsole } from "@/components/admin/superadmin-console";
import { SetupRequiredBanner } from "@/components/ui/primitives";

export default async function AdminPage() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="max-w-lg w-full">
          <SetupRequiredBanner
            title="Supabase Credentials Required"
            description="Configure Supabase environment variables before accessing the Superadmin Control Plane."
            missingVars={["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"]}
          />
        </div>
      </div>
    );
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect("/login");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, account_status")
    .eq("id", user.id)
    .maybeSingle();

  if (!profile || profile.role !== "superadmin" || profile.account_status !== "active") {
    redirect("/dashboard");
  }

  return <SuperadminConsole />;
}
