import Link from "next/link";
import { redirect } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { SuperadminConsole } from "@/components/admin/superadmin-console";
import { BrandLogo } from "@/components/ui/brand-logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
    redirect("/admin/login");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, account_status, email")
    .eq("id", user.id)
    .single();

  if (!profile || profile.role !== "superadmin" || profile.account_status !== "active") {
    return (
      <div className="min-h-screen hero-grid-bg flex flex-col items-center justify-center p-4">
        <div className="mb-6">
          <BrandLogo />
        </div>
        <Card className="w-full max-w-md border-rose-500/30">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-rose-500">
              <ShieldAlert className="h-5 w-5" />
              Superadmin Access Denied
            </CardTitle>
            <CardDescription>
              The currently signed-in account (<strong>{profile?.email || user.email}</strong>) does not have Superadmin privileges.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2.5">
            <Link href="/admin/login">
              <Button className="w-full">Sign In with Superadmin Account</Button>
            </Link>
            <Link href="/dashboard">
              <Button variant="outline" className="w-full">Return to User Dashboard</Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  return <SuperadminConsole />;
}
