import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { SuperadminConsole } from "@/components/admin/superadmin-console";
import { AdminBootstrapCard } from "@/components/admin/admin-bootstrap-card";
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
    .select("role, email")
    .eq("id", user.id)
    .single();

  if (profile?.role !== "superadmin") {
    return <AdminBootstrapCard userEmail={profile?.email || user.email || ""} />;
  }

  return <SuperadminConsole />;
}
