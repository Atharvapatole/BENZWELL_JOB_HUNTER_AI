"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Eye, EyeOff, Lock, Mail, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { BrandLogo } from "@/components/ui/brand-logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, StatusNotice } from "@/components/ui/primitives";
import { ThemeToggle } from "@/components/ui/theme-toggle";

export default function AdminLoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "forgot">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [infoMessage, setInfoMessage] = useState("");

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setInfoMessage("");
    setLoading(true);
    try {
      const res = await fetch("/api/admin/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Administrator authentication failed.");
        toast.error(data.error || "Authentication failed");
        return;
      }
      toast.success("Superadmin authenticated.");
      router.push(data.redirectTo || "/admin");
      router.refresh();
    } catch {
      setError("Network error while signing in.");
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotPassword(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setInfoMessage("");
    setLoading(true);
    try {
      const res = await fetch("/api/admin/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to send recovery email.");
        return;
      }
      setInfoMessage(data.message);
      toast.success("Recovery email requested via Supabase Auth.");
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
          <BrandLogo showSubtitle />
        </Link>
        <div className="flex items-center gap-3">
          <ThemeToggle />
          <Link href="/login">
            <Button variant="ghost" size="sm">User Login</Button>
          </Link>
        </div>
      </header>

      <main className="mx-auto my-8 w-full max-w-md">
        <Card className="border-amber-500/30 shadow-2xl shadow-emerald-950/10">
          <CardHeader className="space-y-2 pb-4">
            <Badge variant="amber" className="w-fit">
              <ShieldAlert className="h-3.5 w-3.5" />
              Restricted Superadmin Portal
            </Badge>
            <CardTitle className="text-2xl font-bold">
              {mode === "login" ? "Superadmin Sign In" : "Superadmin Password Recovery"}
            </CardTitle>
            <CardDescription>
              {mode === "login"
                ? "Independent administrator authentication for BENZWELL AI Control Plane."
                : "Enter your administrator email to receive an official Supabase password reset link."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {error && <StatusNotice type="warning" message={error} />}
            {infoMessage && <StatusNotice type="success" message={infoMessage} />}

            {mode === "login" ? (
              <form onSubmit={handleLogin} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Admin Email
                  </label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                    <Input
                      type="email"
                      required
                      placeholder="info@benzwell.in"
                      className="pl-9"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Password
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setError("");
                        setInfoMessage("");
                        setMode("forgot");
                      }}
                      className="text-xs text-emerald-500 hover:underline cursor-pointer"
                    >
                      Forgot Password?
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                    <Input
                      type={showPassword ? "text" : "password"}
                      required
                      placeholder="Enter administrator password"
                      className="pl-9 pr-10"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                      aria-label="Toggle password visibility"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <Button type="submit" className="w-full" size="lg" loading={loading}>
                  Sign In to Superadmin
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </form>
            ) : (
              <form onSubmit={handleForgotPassword} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Admin Email
                  </label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                    <Input
                      type="email"
                      required
                      placeholder="info@benzwell.in"
                      className="pl-9"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </div>
                </div>
                <Button type="submit" className="w-full" loading={loading}>
                  Send Recovery Link
                </Button>
                <button
                  type="button"
                  onClick={() => {
                    setError("");
                    setInfoMessage("");
                    setMode("login");
                  }}
                  className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-emerald-500 cursor-pointer"
                >
                  <ArrowLeft className="h-3.5 w-3.5" /> Back to Admin Sign In
                </button>
              </form>
            )}
          </CardContent>
        </Card>
      </main>

      <footer className="mx-auto w-full max-w-6xl py-3 text-center text-xs text-slate-500">
        BENZWELL AI — Protected Superadmin Control Plane
      </footer>
    </div>
  );
}
