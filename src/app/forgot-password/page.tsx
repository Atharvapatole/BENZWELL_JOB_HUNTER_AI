"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Mail, ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import { BrandLogo } from "@/components/ui/brand-logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, StatusNotice } from "@/components/ui/primitives";
import { ThemeToggle } from "@/components/ui/theme-toggle";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sentMessage, setSentMessage] = useState("");
  const [error, setError] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSentMessage("");
    setLoading(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to send reset link.");
        return;
      }
      setSentMessage(data.message);
      toast.success("Password reset email requested.");
    } catch {
      setError("Network error while requesting password reset.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen hero-grid-bg flex flex-col justify-between p-4 sm:p-6">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between py-2">
        <Link href="/">
          <BrandLogo />
        </Link>
        <ThemeToggle />
      </header>

      <main className="mx-auto my-8 w-full max-w-md">
        <Card>
          <CardHeader>
            <CardTitle className="text-xl">Reset Your Password</CardTitle>
            <CardDescription>
              Enter your registered email address and we will send a recovery link via Supabase Auth.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {error && <StatusNotice type="warning" message={error} />}
            {sentMessage && <StatusNotice type="success" message={sentMessage} />}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <Input
                    type="email"
                    required
                    placeholder="you@example.com"
                    className="pl-9"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
              </div>
              <Button type="submit" className="w-full" loading={loading}>
                Send Password Reset Link
              </Button>
            </form>

            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-emerald-500"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to Sign In
            </Link>
          </CardContent>
        </Card>
      </main>
      <div />
    </div>
  );
}
