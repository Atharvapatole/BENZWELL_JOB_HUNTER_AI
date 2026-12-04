"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { BrandLogo } from "@/components/ui/brand-logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, StatusNotice } from "@/components/ui/primitives";

export function AdminBootstrapCard({ userEmail }: { userEmail: string }) {
  const router = useRouter();
  const [secret, setSecret] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleBootstrap(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/admin/bootstrap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Authorization denied.");
        return;
      }
      toast.success("Superadmin role granted!");
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen hero-grid-bg flex flex-col items-center justify-center p-4">
      <div className="mb-6">
        <BrandLogo />
      </div>
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-amber-500" />
            Superadmin Access Required
          </CardTitle>
          <CardDescription>
            Signed in as <strong>{userEmail}</strong>. Enter your server-side{" "}
            <code>SUPERADMIN_BOOTSTRAP_SECRET</code> (or sign in with <code>SUPERADMIN_BOOTSTRAP_EMAIL</code>) to activate admin privileges.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {error && <StatusNotice type="warning" message={error} />}
          <form onSubmit={handleBootstrap} className="space-y-3">
            <Input
              type="password"
              placeholder="SUPERADMIN_BOOTSTRAP_SECRET"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
            />
            <Button type="submit" className="w-full" loading={loading}>
              Verify & Activate Superadmin
            </Button>
          </form>
          <Link href="/dashboard" className="block text-center text-xs text-slate-500 hover:text-emerald-500">
            Return to User Dashboard
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}
