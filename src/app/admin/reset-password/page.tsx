"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Lock, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { BrandLogo } from "@/components/ui/brand-logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, StatusNotice } from "@/components/ui/primitives";

function AdminResetPasswordInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [hasSession, setHasSession] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const errParam = searchParams.get("error");
    const hashParams =
      typeof window !== "undefined" && window.location.hash
        ? new URLSearchParams(window.location.hash.slice(1))
        : null;
    const hashErr = hashParams?.get("error_description") || hashParams?.get("error");

    (async () => {
      try {
        if (errParam === "expired" || errParam === "invalid_link" || hashErr) {
          setError(
            hashErr ||
              "This password recovery link is invalid or has expired. Please request a new link from Superadmin Sign In."
          );
          return;
        }
        const supabase = createSupabaseBrowserClient();
        const { data } = await supabase.auth.getSession();
        if (!data.session) {
          setError(
            "No active password recovery session found. Please open the reset link from your email or request a new one."
          );
        } else {
          setHasSession(true);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Unable to verify recovery session.");
      } finally {
        setCheckingSession(false);
      }
    })();
  }, [searchParams]);

  async function handleUpdate(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
      setError("Password must be at least 8 characters and include letters and numbers.");
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setLoading(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: updateErr } = await supabase.auth.updateUser({ password });
      if (updateErr) {
        setError(updateErr.message);
        return;
      }
      await supabase.auth.signOut();
      toast.success("Password updated! Sign in with your new Superadmin password.");
      router.push("/admin/login");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update password.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card className="w-full max-w-md border-amber-500/30">
      <CardHeader className="space-y-2">
        <Badge variant="amber" className="w-fit">
          <ShieldAlert className="h-3.5 w-3.5" /> Superadmin Recovery
        </Badge>
        <CardTitle>Set New Superadmin Password</CardTitle>
        <CardDescription>
          Enter and confirm your new password for the BENZWELL AI administrator account.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && <StatusNotice type="warning" message={error} />}
        {checkingSession ? (
          <p className="text-xs text-slate-500">Verifying recovery session...</p>
        ) : hasSession ? (
          <form onSubmit={handleUpdate} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium">New Password</label>
              <div className="relative">
                <Lock className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <Input
                  type="password"
                  required
                  minLength={8}
                  placeholder="Min. 8 chars with letters & numbers"
                  className="pl-9"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium">Confirm New Password</label>
              <div className="relative">
                <Lock className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <Input
                  type="password"
                  required
                  minLength={8}
                  placeholder="Re-enter new password"
                  className="pl-9"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              </div>
            </div>
            <Button type="submit" className="w-full" loading={loading}>
              Update Superadmin Password
            </Button>
          </form>
        ) : (
          <Link href="/admin/login" className="block">
            <Button variant="outline" className="w-full">
              Back to Superadmin Sign In
            </Button>
          </Link>
        )}
      </CardContent>
    </Card>
  );
}

export default function AdminResetPasswordPage() {
  return (
    <div className="min-h-screen hero-grid-bg flex flex-col justify-center items-center p-4">
      <div className="mb-6">
        <Link href="/">
          <BrandLogo />
        </Link>
      </div>
      <Suspense fallback={<div className="text-xs text-slate-500">Loading...</div>}>
        <AdminResetPasswordInner />
      </Suspense>
    </div>
  );
}
