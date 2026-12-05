"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Lock } from "lucide-react";
import { toast } from "sonner";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { BrandLogo } from "@/components/ui/brand-logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, StatusNotice } from "@/components/ui/primitives";

function ResetPasswordInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [hasSession, setHasSession] = useState(false);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const errParam = searchParams.get("error");
    (async () => {
      try {
        if (errParam === "expired" || errParam === "invalid_link") {
          setError("This password reset link is invalid or expired. Please request a new one.");
          return;
        }
        const supabase = createSupabaseBrowserClient();
        const { data } = await supabase.auth.getSession();
        if (!data.session) {
          setError("No active recovery session. Please request a fresh password reset link.");
        } else {
          setHasSession(true);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to verify reset session.");
      } finally {
        setChecking(false);
      }
    })();
  }, [searchParams]);

  async function handleUpdate(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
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
      toast.success("Password updated. Redirecting to dashboard...");
      router.push("/dashboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update password.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>Set New Password</CardTitle>
        <CardDescription>Choose a strong new password for your BENZWELL AI account.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && <StatusNotice type="warning" message={error} />}
        {checking ? (
          <p className="text-xs text-slate-500">Verifying recovery link...</p>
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
                  className="pl-9"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium">Confirm Password</label>
              <div className="relative">
                <Lock className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <Input
                  type="password"
                  required
                  minLength={8}
                  className="pl-9"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              </div>
            </div>
            <Button type="submit" className="w-full" loading={loading}>
              Update Password
            </Button>
          </form>
        ) : (
          <Link href="/forgot-password" className="block">
            <Button variant="outline" className="w-full">
              Request New Reset Link
            </Button>
          </Link>
        )}
      </CardContent>
    </Card>
  );
}

export default function ResetPasswordPage() {
  return (
    <div className="min-h-screen hero-grid-bg flex flex-col justify-center items-center p-4">
      <div className="mb-6">
        <Link href="/">
          <BrandLogo />
        </Link>
      </div>
      <Suspense fallback={<div className="text-xs text-slate-500">Loading...</div>}>
        <ResetPasswordInner />
      </Suspense>
    </div>
  );
}
