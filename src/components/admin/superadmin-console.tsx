"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity,
  ArrowLeft,
  Bot,
  CheckCircle2,
  Database,
  Play,
  Send,
  Settings2,
  ShieldAlert,
  Users,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { BrandLogo } from "@/components/ui/brand-logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Switch } from "@/components/ui/primitives";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { formatRelativeDate } from "@/lib/utils";
import type { JobSourceConfigRecord, ProviderHealthRecord } from "@/types/database";

interface AdminOverview {
  metrics: {
    totalUsers: number;
    activeUsers: number;
    totalResumes: number;
    totalJobs: number;
    totalApplications: number;
    successfulApplications: number;
    failedApplications: number;
    telegramConnectedUsers: number;
    activeAiTasks: number;
    aiRequestsToday: number;
    providerErrorsToday: number;
  };
  providerHealth: ProviderHealthRecord[];
  providerKeysMasked: Record<string, { configured: boolean; masked: string }>;
  telegram: {
    configured: boolean;
    tokenMasked: string;
    botUsername: string;
    enabled: boolean;
    webhookConfigured: boolean;
    lastWebhookActivity: string | null;
  };
  jobSources: JobSourceConfigRecord[];
  globalAutomation: Record<string, unknown>;
  logs: {
    aiUsage: Array<Record<string, unknown>>;
    aiTasks: Array<Record<string, unknown>>;
    auditLogs: Array<Record<string, unknown>>;
    telegramReports: Array<Record<string, unknown>>;
  };
}

interface AdminUserRow {
  id: string;
  full_name: string;
  email: string;
  mobile: string;
  role: string;
  account_status: string;
  automation_suspended: boolean;
  has_resume: boolean;
  telegram_connected: boolean;
  agent_active: boolean;
  daily_application_limit: number;
  total_applications: number;
  created_at: string;
}

interface TestResult {
  target: string;
  ok: boolean;
  latencyMs: number;
  details?: string;
  error?: string | null;
  testedAt: string;
}

const TEST_TARGETS = [
  { key: "openrouter", label: "Test OpenRouter" },
  { key: "groq", label: "Test Groq" },
  { key: "gemini", label: "Test Gemini" },
  { key: "telegram", label: "Test Telegram" },
  { key: "supabase", label: "Test Supabase" },
  { key: "job_discovery", label: "Test Job Discovery" },
  { key: "resume_extraction", label: "Test Resume Extraction" },
  { key: "ai_matching", label: "Test AI Job Matching" },
  { key: "application_preparation", label: "Test Application Prep" },
  { key: "scheduled_worker", label: "Test Scheduled Worker" },
];

export function SuperadminConsole() {
  const router = useRouter();
  const [tab, setTab] = useState<"overview" | "ai" | "telegram" | "sources" | "users" | "logs" | "tests">("overview");
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [loading, setLoading] = useState(true);

  // Provider form edits
  const [providerKeysInput, setProviderKeysInput] = useState<Record<string, string>>({});
  const [providerModels, setProviderModels] = useState<Record<string, string>>({});
  const [providerPriorities, setProviderPriorities] = useState<Record<string, number>>({});
  const [providerLimits, setProviderLimits] = useState<Record<string, number>>({});
  const [providerEnabled, setProviderEnabled] = useState<Record<string, boolean>>({});

  // Telegram form
  const [tgToken, setTgToken] = useState("");
  const [tgUsername, setTgUsername] = useState("");
  const [tgWebhookSecret, setTgWebhookSecret] = useState("");

  // Global settings
  const [globalPause, setGlobalPause] = useState(false);
  const [defaultLimit, setDefaultLimit] = useState(10);
  const [minMatch, setMinMatch] = useState(65);
  const [autoApplyGlobal, setAutoApplyGlobal] = useState(true);
  const [resumeGenGlobal, setResumeGenGlobal] = useState(true);

  // Tests
  const [testingTarget, setTestingTarget] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, TestResult>>({});

  const loadData = useCallback(async () => {
    try {
      const [ovRes, usrRes] = await Promise.all([
        fetch("/api/admin/overview"),
        fetch("/api/admin/users"),
      ]);
      if (ovRes.ok) {
        const ov: AdminOverview = await ovRes.json();
        setOverview(ov);
        const m: Record<string, string> = {};
        const p: Record<string, number> = {};
        const l: Record<string, number> = {};
        const e: Record<string, boolean> = {};
        for (const ph of ov.providerHealth) {
          m[ph.provider] = ph.default_model;
          p[ph.provider] = ph.priority;
          l[ph.provider] = ph.daily_request_limit;
          e[ph.provider] = ph.enabled;
        }
        setProviderModels(m);
        setProviderPriorities(p);
        setProviderLimits(l);
        setProviderEnabled(e);
        setTgUsername(ov.telegram.botUsername || "");
        const ga = ov.globalAutomation || {};
        setGlobalPause(Boolean(ga.global_pause));
        setDefaultLimit(Number(ga.default_daily_app_limit) || 10);
        setMinMatch(Number(ga.min_match_score) || 65);
        setAutoApplyGlobal(ga.auto_apply_globally_enabled !== false);
        setResumeGenGlobal(ga.resume_generation_enabled !== false);
      }
      if (usrRes.ok) {
        const usr = await usrRes.json();
        setUsers(usr.users || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function saveProvider(provider: string) {
    const res = await fetch("/api/admin/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        section: "ai_provider",
        provider,
        enabled: providerEnabled[provider] ?? true,
        priority: providerPriorities[provider] ?? 1,
        default_model: providerModels[provider] ?? "",
        daily_request_limit: providerLimits[provider] ?? 500,
        api_key: providerKeysInput[provider] || "",
      }),
    });
    if (res.ok) {
      toast.success(`${provider.toUpperCase()} configuration saved.`);
      setProviderKeysInput((prev) => ({ ...prev, [provider]: "" }));
      loadData();
    } else {
      const d = await res.json();
      toast.error(d.error || "Failed to save provider.");
    }
  }

  async function saveGlobalAutomation() {
    const res = await fetch("/api/admin/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        section: "global_automation",
        settings: {
          global_pause: globalPause,
          default_daily_app_limit: defaultLimit,
          min_match_score: minMatch,
          auto_apply_globally_enabled: autoApplyGlobal,
          resume_generation_enabled: resumeGenGlobal,
        },
      }),
    });
    if (res.ok) {
      toast.success("Global automation settings updated.");
      loadData();
    } else {
      toast.error("Failed to update global settings.");
    }
  }

  async function telegramAdminAction(action: string) {
    const res = await fetch("/api/admin/telegram", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action,
        bot_token: tgToken,
        bot_username: tgUsername,
        webhook_secret: tgWebhookSecret,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || `Telegram ${action} failed`);
      return;
    }
    toast.success(`Telegram ${action} succeeded!`);
    setTgToken("");
    setTgWebhookSecret("");
    loadData();
  }

  async function runAdminTest(target: string) {
    setTestingTarget(target);
    try {
      const res = await fetch("/api/admin/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target }),
      });
      const result: TestResult = await res.json();
      setTestResults((prev) => ({ ...prev, [target]: result }));
      if (result.ok) toast.success(`${target}: OK (${result.latencyMs}ms)`);
      else toast.error(`${target}: ${result.error || "Failed"}`);
    } finally {
      setTestingTarget(null);
    }
  }

  if (loading || !overview) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#060B18]">
        <div className="h-9 w-9 animate-spin rounded-full border-2 border-emerald-500 border-t-transparent" />
      </div>
    );
  }

  const tabs = [
    { id: "overview", label: "Overview", icon: Activity },
    { id: "ai", label: "AI Providers", icon: Bot },
    { id: "telegram", label: "Telegram Config", icon: Send },
    { id: "sources", label: "Job Sources & Limits", icon: Settings2 },
    { id: "users", label: "Users", icon: Users },
    { id: "logs", label: "System Logs", icon: Database },
    { id: "tests", label: "Test Tools", icon: Play },
  ] as const;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#060B18]">
      <header className="sticky top-0 z-20 border-b border-slate-200 dark:border-slate-800 bg-white/85 dark:bg-[#0B1324]/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4">
          <div className="flex items-center gap-3">
            <BrandLogo size="sm" />
            <Badge variant="amber">
              <ShieldAlert className="h-3 w-3" /> Superadmin Control Plane
            </Badge>
          </div>
          <div className="flex items-center gap-2.5">
            <Link href="/dashboard">
              <Button variant="outline" size="sm">
                <ArrowLeft className="h-3.5 w-3.5" /> User Dashboard
              </Button>
            </Link>
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                await fetch("/api/auth/logout", { method: "POST" });
                router.push("/admin/login");
                router.refresh();
              }}
            >
              Sign Out
            </Button>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 space-y-6">
        <div className="flex flex-wrap gap-2">
          {tabs.map((t) => {
            const Icon = t.icon;
            return (
              <Button
                key={t.id}
                size="sm"
                variant={tab === t.id ? "primary" : "outline"}
                onClick={() => setTab(t.id)}
              >
                <Icon className="h-3.5 w-3.5" /> {t.label}
              </Button>
            );
          })}
        </div>

        {/* OVERVIEW */}
        {tab === "overview" && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["Total Users", overview.metrics.totalUsers, `${overview.metrics.activeUsers} active`],
              ["Resumes Uploaded", overview.metrics.totalResumes, "Private Storage"],
              ["Jobs Discovered", overview.metrics.totalJobs, "Deduplicated catalog"],
              ["Total Applications", overview.metrics.totalApplications, `${overview.metrics.successfulApplications} applied / ${overview.metrics.failedApplications} failed`],
              ["Telegram Connected", overview.metrics.telegramConnectedUsers, "Verified chat IDs"],
              ["Active AI Tasks", overview.metrics.activeAiTasks, "Queue & running"],
              ["AI Requests Today", overview.metrics.aiRequestsToday, `${overview.metrics.providerErrorsToday} errors today`],
              ["System Health", overview.globalAutomation?.global_pause ? "PAUSED" : "OPERATIONAL", "Global switch"],
            ].map(([label, val, sub]) => (
              <Card key={String(label)}>
                <CardContent className="p-5">
                  <p className="text-xs text-slate-500">{label}</p>
                  <p className="mt-1 text-2xl font-bold">{val}</p>
                  <p className="mt-1 text-xs text-slate-500">{sub}</p>
                </CardContent>
              </Card>
            ))}
          </div>
        )}

        {/* AI PROVIDERS */}
        {tab === "ai" && (
          <div className="grid gap-5 lg:grid-cols-3">
            {overview.providerHealth.map((ph) => {
              const keyInfo = overview.providerKeysMasked[ph.provider];
              return (
                <Card key={ph.provider}>
                  <CardHeader>
                    <div className="flex items-center justify-between">
                      <CardTitle className="uppercase">{ph.provider}</CardTitle>
                      <Badge variant={keyInfo?.configured ? "emerald" : "amber"}>
                        {keyInfo?.configured ? `Key: ${keyInfo.masked}` : "Unconfigured"}
                      </Badge>
                    </div>
                    <CardDescription>
                      Status: {ph.status} • Avg latency: {ph.avg_latency_ms}ms
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span>Enabled</span>
                      <Switch
                        checked={providerEnabled[ph.provider] ?? ph.enabled}
                        onCheckedChange={(v) =>
                          setProviderEnabled((prev) => ({ ...prev, [ph.provider]: v }))
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <label>New API Key (leave blank to keep existing)</label>
                      <Input
                        type="password"
                        placeholder="Paste secret key..."
                        value={providerKeysInput[ph.provider] || ""}
                        onChange={(e) =>
                          setProviderKeysInput((prev) => ({ ...prev, [ph.provider]: e.target.value }))
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <label>Default Model ID</label>
                      <Input
                        value={providerModels[ph.provider] ?? ph.default_model}
                        onChange={(e) =>
                          setProviderModels((prev) => ({ ...prev, [ph.provider]: e.target.value }))
                        }
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <label>Priority (1=First)</label>
                        <Input
                          type="number"
                          value={providerPriorities[ph.provider] ?? ph.priority}
                          onChange={(e) =>
                            setProviderPriorities((prev) => ({
                              ...prev,
                              [ph.provider]: Number(e.target.value),
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1">
                        <label>Daily Limit</label>
                        <Input
                          type="number"
                          value={providerLimits[ph.provider] ?? ph.daily_request_limit}
                          onChange={(e) =>
                            setProviderLimits((prev) => ({
                              ...prev,
                              [ph.provider]: Number(e.target.value),
                            }))
                          }
                        />
                      </div>
                    </div>
                    <Button className="w-full" onClick={() => saveProvider(ph.provider)}>
                      Save {ph.provider.toUpperCase()}
                    </Button>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}

        {/* TELEGRAM CONFIG */}
        {tab === "telegram" && (
          <Card className="max-w-2xl">
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>Centralized Telegram Bot Settings</CardTitle>
                  <CardDescription>
                    Users connect via QR code to this single bot. Stored tokens are encrypted server-side.
                  </CardDescription>
                </div>
                <Badge variant={overview.telegram.configured ? "emerald" : "amber"}>
                  {overview.telegram.configured ? `Configured (${overview.telegram.tokenMasked})` : "Not Set"}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1">
                <label className="text-xs font-medium">Telegram Bot Token</label>
                <Input
                  type="password"
                  placeholder="123456789:ABCdef... (leave blank to keep current)"
                  value={tgToken}
                  onChange={(e) => setTgToken(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Telegram Bot Username</label>
                <Input
                  placeholder="BenzwellJobHunterBot"
                  value={tgUsername}
                  onChange={(e) => setTgUsername(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Webhook Secret (Optional, auto-generated if empty)</label>
                <Input
                  type="password"
                  placeholder="Custom webhook secret token"
                  value={tgWebhookSecret}
                  onChange={(e) => setTgWebhookSecret(e.target.value)}
                />
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1">
                <p>Webhook Registered: <strong>{overview.telegram.webhookConfigured ? "Yes" : "No"}</strong></p>
                <p>Last Webhook Activity: <strong>{formatRelativeDate(overview.telegram.lastWebhookActivity)}</strong></p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => telegramAdminAction("save")}>Save Configuration</Button>
                <Button variant="secondary" onClick={() => telegramAdminAction("test")}>Test Bot Connection</Button>
                <Button variant="outline" onClick={() => telegramAdminAction("register_webhook")}>Register Webhook</Button>
                <Button variant="danger" onClick={() => telegramAdminAction("disconnect")}>Disconnect Bot</Button>
              </div>
            </CardContent>
          </Card>
        )}

        {/* JOB SOURCES & GLOBAL LIMITS */}
        {tab === "sources" && (
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Job Source Adapters</CardTitle>
                <CardDescription>Toggle authorized sources and view sync status.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {overview.jobSources.map((src) => (
                  <div
                    key={src.source_key}
                    className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-sm">{src.display_name}</p>
                      <p className="text-slate-500">
                        Last sync: {formatRelativeDate(src.last_sync_at)}
                        {src.last_error ? ` • Error: ${src.last_error}` : ""}
                      </p>
                    </div>
                    <Switch
                      checked={src.enabled}
                      onCheckedChange={async (v) => {
                        await fetch("/api/admin/settings", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            section: "job_source",
                            source_key: src.source_key,
                            enabled: v,
                            rate_limit_per_min: src.rate_limit_per_min,
                            max_jobs_per_run: src.max_jobs_per_run,
                          }),
                        });
                        toast.success(`${src.source_key} ${v ? "enabled" : "disabled"}`);
                        loadData();
                      }}
                    />
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Global Application & Safety Controls</CardTitle>
                <CardDescription>Platform-wide automation kill switch and defaults.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 text-sm">
                <div className="flex items-center justify-between rounded-xl border border-rose-500/30 bg-rose-500/5 p-3.5">
                  <div>
                    <p className="font-semibold text-rose-500">Global Automation Pause</p>
                    <p className="text-xs text-slate-500">Immediately halts all scheduled cron jobs platform-wide.</p>
                  </div>
                  <Switch checked={globalPause} onCheckedChange={setGlobalPause} />
                </div>
                <div className="flex items-center justify-between">
                  <span>Auto-Apply Globally Enabled</span>
                  <Switch checked={autoApplyGlobal} onCheckedChange={setAutoApplyGlobal} />
                </div>
                <div className="flex items-center justify-between">
                  <span>AI Resume Generation Enabled</span>
                  <Switch checked={resumeGenGlobal} onCheckedChange={setResumeGenGlobal} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs">Default Daily App Limit</label>
                    <Input
                      type="number"
                      value={defaultLimit}
                      onChange={(e) => setDefaultLimit(Number(e.target.value))}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs">Minimum Match Score (%)</label>
                    <Input
                      type="number"
                      value={minMatch}
                      onChange={(e) => setMinMatch(Number(e.target.value))}
                    />
                  </div>
                </div>
                <Button onClick={saveGlobalAutomation} className="w-full">
                  Save Global Settings
                </Button>
              </CardContent>
            </Card>
          </div>
        )}

        {/* USER MANAGEMENT */}
        {tab === "users" && (
          <Card>
            <CardHeader>
              <CardTitle>Registered Users ({users.length})</CardTitle>
              <CardDescription>Manage account status, automation permissions, and limits.</CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="p-3">User</th>
                    <th className="p-3">Resume</th>
                    <th className="p-3">Telegram</th>
                    <th className="p-3">Agent</th>
                    <th className="p-3">Apps</th>
                    <th className="p-3">Status</th>
                    <th className="p-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td className="p-3">
                        <p className="font-semibold">{u.full_name} ({u.role})</p>
                        <p className="text-slate-500">{u.email} • {u.mobile}</p>
                      </td>
                      <td className="p-3">{u.has_resume ? "Uploaded" : "None"}</td>
                      <td className="p-3">{u.telegram_connected ? "Connected" : "No"}</td>
                      <td className="p-3">{u.agent_active ? "Active" : "Paused"}</td>
                      <td className="p-3">{u.total_applications} (lim {u.daily_application_limit})</td>
                      <td className="p-3">
                        <Badge variant={u.account_status === "active" ? "emerald" : "rose"}>
                          {u.account_status}
                        </Badge>
                      </td>
                      <td className="p-3 text-right space-x-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            const nextStatus = u.account_status === "active" ? "suspended" : "active";
                            await fetch("/api/admin/users", {
                              method: "PATCH",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ userId: u.id, account_status: nextStatus }),
                            });
                            toast.success(`User marked ${nextStatus}`);
                            loadData();
                          }}
                        >
                          {u.account_status === "active" ? "Suspend" : "Reactivate"}
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={async () => {
                            await fetch("/api/admin/users", {
                              method: "PATCH",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({
                                userId: u.id,
                                automation_suspended: !u.automation_suspended,
                              }),
                            });
                            toast.success("Updated automation suspension.");
                            loadData();
                          }}
                        >
                          {u.automation_suspended ? "Enable Auto" : "Pause Auto"}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        )}

        {/* SYSTEM LOGS */}
        {tab === "logs" && (
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>AI Provider Usage Logs</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 max-h-96 overflow-y-auto text-xs">
                {overview.logs.aiUsage.map((l, idx) => (
                  <div key={idx} className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 flex justify-between">
                    <span>{String(l.provider)} • {String(l.operation)} ({String(l.latency_ms)}ms)</span>
                    <Badge variant={l.success ? "emerald" : "rose"}>{l.success ? "OK" : "Err"}</Badge>
                  </div>
                ))}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Scheduled Tasks & Audit Trail</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 max-h-96 overflow-y-auto text-xs">
                {overview.logs.auditLogs.map((a, idx) => (
                  <div key={idx} className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 flex justify-between">
                    <span className="font-mono">{String(a.action)}</span>
                    <span className="text-slate-500">{formatRelativeDate(String(a.created_at))}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        )}

        {/* TEST TOOLS */}
        {tab === "tests" && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {TEST_TARGETS.map((t) => {
              const res = testResults[t.key];
              return (
                <Card key={t.key}>
                  <CardContent className="p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-sm">{t.label}</span>
                      {res && (
                        res.ok ? (
                          <CheckCircle2 className="h-5 w-5 text-emerald-500" />
                        ) : (
                          <XCircle className="h-5 w-5 text-rose-500" />
                        )
                      )}
                    </div>
                    <Button
                      size="sm"
                      className="w-full"
                      loading={testingTarget === t.key}
                      onClick={() => runAdminTest(t.key)}
                    >
                      Run Test
                    </Button>
                    {res && (
                      <div className="rounded-xl bg-slate-50 dark:bg-[#070D1B] p-3 text-xs space-y-1">
                        <p>Latency: <strong>{res.latencyMs}ms</strong></p>
                        {res.details && <p className="text-emerald-500">{res.details}</p>}
                        {res.error && <p className="text-rose-500">{res.error}</p>}
                        <p className="text-[10px] text-slate-500">Tested: {new Date(res.testedAt).toLocaleTimeString()}</p>
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
