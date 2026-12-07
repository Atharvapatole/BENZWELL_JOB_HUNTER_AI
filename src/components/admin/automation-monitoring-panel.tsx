"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  Sliders,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Select, Switch } from "@/components/ui/primitives";
import { formatRelativeDate } from "@/lib/utils";
import type { JobSourceConfigRecord, SchedulerRunRecord } from "@/types/database";

interface AutomationMonitoringData {
  scheduler: {
    enabled: boolean;
    time: string;
    timezone: string;
    catchup_enabled: boolean;
    cron_schedule_utc: string;
    globalPaused: boolean;
    nextScheduledRunAt: string;
    lastRun: SchedulerRunRecord | null;
    lastSuccessfulRun: SchedulerRunRecord | null;
    lastError: string | null;
    recentRuns: SchedulerRunRecord[];
  };
  discovery: {
    totalEligibleUsers: number;
    usersProcessedToday: number;
    tasksPending: number;
    tasksProcessing: number;
    tasksRetryScheduled: number;
    tasksCompleted: number;
    tasksFailed: number;
    needsSetup: number;
    jobsDiscoveredToday: number;
    relevantJobsToday: number;
  };
  reports: {
    generatedToday: number;
    sentToday: number;
    pendingToday: number;
    failedToday: number;
    lastSuccessfulDelivery: string | null;
    failedDeliveries: Array<{
      id: string;
      user_id: string;
      user_email: string;
      error_message: string | null;
      created_at: string;
    }>;
  };
  matchingWeights: {
    skills: number;
    title: number;
    experience: number;
    description: number;
    location: number;
    education: number;
    salary_employment: number;
  };
  tasks: Array<{
    id: string;
    user_id: string;
    user_name: string;
    user_email: string;
    trigger_source: string;
    schedule_date: string;
    status: string;
    progress_message: string;
    discovered_count: number;
    relevant_count: number;
    dream_count: number;
    report_sent: boolean;
    report_error: string | null;
    error_message: string | null;
    retry_count: number;
    created_at: string;
  }>;
  jobSources: JobSourceConfigRecord[];
  usersList: Array<{ id: string; full_name: string; email: string }>;
}

interface MaskedQStashCredsState {
  allConfigured: boolean;
  tokenConfigured: boolean;
  tokenMasked: string;
  tokenSource: "superadmin" | "env" | "none";
  currentKeyConfigured: boolean;
  currentKeyMasked: string;
  currentKeySource: "superadmin" | "env" | "none";
  nextKeyConfigured: boolean;
  nextKeyMasked: string;
  nextKeySource: "superadmin" | "env" | "none";
}

interface QStashTestOutcome {
  ok: boolean;
  qstashApi: "Connected" | "Failed";
  signingKeys: "Configured" | "Partial" | "Missing";
  schedulerRegistration: "Registered" | "Not Registered";
  lastConnectionTest: string;
  scheduleId: string | null;
  scheduleCount: number;
  error: string | null;
}

interface SchedulerHealthData {
  systemHealth: {
    supabaseConnected: boolean;
    supabaseError: string | null;
    qstash: {
      envConfigured: boolean;
      hasToken: boolean;
      hasSigningKeys: boolean;
      credentials?: MaskedQStashCredsState;
      qstashConnected: boolean;
      scheduleRegistered: boolean;
      scheduleId: string | null;
      destinationUrl: string | null;
      cron: string;
      isPaused: boolean;
      nextScheduleTime: string | null;
      lastScheduleTime: string | null;
      lastRegisteredAt: string | null;
      lastTestedAt?: string | null;
      lastTestOk?: boolean | null;
      lastTestError?: string | null;
      qstashError: string | null;
    };
    lastHeartbeat: {
      last_triggered_at: string;
      status: string;
      processed_users: number;
      queued_users: number;
      recovered_users: number;
      error_message: string | null;
    } | null;
    recentFailures: Array<{
      id: string;
      user_id: string;
      execution_date: string;
      error_message: string | null;
    }>;
  };
  executionStats: {
    totalToday: number;
    completed: number;
    failed: number;
    pending: number;
    running: number;
    totalJobsDiscoveredToday: number;
    totalAppsSubmittedToday: number;
  };
  userSchedules: Array<{
    id: string;
    user_id: string;
    user_name: string;
    user_email: string;
    enabled: boolean;
    scheduled_time: string;
    timezone: string;
    last_run_at: string | null;
    next_run_at: string | null;
    automation_suspended: boolean;
    latest_run_id: string | null;
    latest_status: string;
    latest_execution_date: string | null;
    latest_error: string | null;
  }>;
  runs: Array<{
    id: string;
    user_id: string;
    user_name: string;
    user_email: string;
    execution_date: string;
    status: string;
    trigger_source: string;
    jobs_discovered: number;
    relevant_jobs: number;
    applications_submitted: number;
    telegram_report_sent: boolean;
    error_message: string | null;
    retry_count: number;
    started_at: string | null;
    completed_at: string | null;
  }>;
  logs: Array<{
    id: string;
    execution_id: string;
    user_id: string;
    event_type: string;
    message: string;
    created_at: string;
  }>;
}

export function AutomationMonitoringPanel({
  onReloadOverview,
}: {
  onReloadOverview: () => void;
}) {
  const [data, setData] = useState<AutomationMonitoringData | null>(null);
  const [qstashHealth, setQstashHealth] = useState<SchedulerHealthData | null>(null);
  const [qstashCreds, setQstashCreds] = useState<MaskedQStashCredsState | null>(null);
  const [inspectedUserId, setInspectedUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [filterUserId, setFilterUserId] = useState("");

  // QStash Credential form inputs (never pre-filled with real secrets)
  const [qstashTokenInput, setQstashTokenInput] = useState("");
  const [qstashCurrentKeyInput, setQstashCurrentKeyInput] = useState("");
  const [qstashNextKeyInput, setQstashNextKeyInput] = useState("");
  const [showQstashToken, setShowQstashToken] = useState(false);
  const [showCurrentKey, setShowCurrentKey] = useState(false);
  const [showNextKey, setShowNextKey] = useState(false);
  const [confirmClearQStash, setConfirmClearQStash] = useState(false);
  const [qstashTestResult, setQstashTestResult] = useState<QStashTestOutcome | null>(null);

  // Editable schedule & weights
  const [schedTime, setSchedTime] = useState("08:00");
  const [schedTz, setSchedTz] = useState("Asia/Kolkata");
  const [catchupEnabled, setCatchupEnabled] = useState(true);
  const [weights, setWeights] = useState({
    skills: 30,
    title: 20,
    experience: 15,
    description: 15,
    location: 10,
    education: 5,
    salary_employment: 5,
  });

  const fetchSnapshot = useCallback(async (uid: string) => {
    const qs = uid ? `?userId=${encodeURIComponent(uid)}` : "";
    const [autoRes, healthRes, credsRes] = await Promise.all([
      fetch(`/api/admin/automation${qs}`, { cache: "no-store" }),
      fetch(`/api/scheduler/health${qs}`, { cache: "no-store" }),
      fetch("/api/admin/qstash", { cache: "no-store" }),
    ]);
    const autoData = autoRes.ok ? ((await autoRes.json()) as AutomationMonitoringData) : null;
    const healthData = healthRes.ok ? ((await healthRes.json()) as SchedulerHealthData) : null;
    const credsData = credsRes.ok
      ? ((await credsRes.json()) as { credentials?: MaskedQStashCredsState })
      : null;
    return { autoData, healthData, credsData };
  }, []);

  const refresh = useCallback(async () => {
    const { autoData, healthData, credsData } = await fetchSnapshot(filterUserId);
    if (autoData) {
      setData(autoData);
      setSchedTime(autoData.scheduler.time || "08:00");
      setSchedTz(autoData.scheduler.timezone || "Asia/Kolkata");
      setCatchupEnabled(autoData.scheduler.catchup_enabled);
      setWeights(autoData.matchingWeights);
    }
    if (healthData) setQstashHealth(healthData);
    if (credsData?.credentials) setQstashCreds(credsData.credentials);
    else if (healthData?.systemHealth.qstash.credentials) {
      setQstashCreds(healthData.systemHealth.qstash.credentials);
    }
    setLoading(false);
  }, [fetchSnapshot, filterUserId]);

  useEffect(() => {
    let active = true;
    fetchSnapshot(filterUserId)
      .then(({ autoData, healthData, credsData }) => {
        if (!active) return;
        if (autoData) {
          setData(autoData);
          setSchedTime(autoData.scheduler.time || "08:00");
          setSchedTz(autoData.scheduler.timezone || "Asia/Kolkata");
          setCatchupEnabled(autoData.scheduler.catchup_enabled);
          setWeights(autoData.matchingWeights);
        }
        if (healthData) setQstashHealth(healthData);
        if (credsData?.credentials) setQstashCreds(credsData.credentials);
        else if (healthData?.systemHealth.qstash.credentials) {
          setQstashCreds(healthData.systemHealth.qstash.credentials);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchSnapshot, filterUserId]);

  async function qstashCredAction(action: "save" | "update" | "test" | "clear") {
    setBusyAction(`creds_${action}`);
    try {
      const res = await fetch("/api/admin/qstash", {
        method: action === "clear" ? "DELETE" : "POST",
        headers: { "Content-Type": "application/json" },
        body:
          action === "clear"
            ? undefined
            : JSON.stringify({
                action,
                qstash_token: qstashTokenInput,
                qstash_current_signing_key: qstashCurrentKeyInput,
                qstash_next_signing_key: qstashNextKeyInput,
              }),
      });
      const json = await res.json();

      if (action === "test") {
        setQstashTestResult(json as QStashTestOutcome);
        if (!res.ok || !json.ok) {
          toast.error(json.error || "QStash connection test failed.");
        } else {
          toast.success(
            `QStash API connected (${json.scheduleCount ?? 0} schedule(s), Signing keys: ${json.signingKeys}).`
          );
        }
        await refresh();
        return;
      }

      if (!res.ok) {
        toast.error(json.error || `QStash credential ${action} failed`);
        return;
      }

      if (action === "clear") {
        setConfirmClearQStash(false);
        setQstashTestResult(null);
        toast.success("Saved QStash credentials cleared from database.");
      } else {
        setQstashTokenInput("");
        setQstashCurrentKeyInput("");
        setQstashNextKeyInput("");
        toast.success(
          `Saved QStash credentials (${(json.updatedFields || []).join(", ") || "updated"}).`
        );
      }
      if (json.credentials) setQstashCreds(json.credentials);
      await refresh();
    } finally {
      setBusyAction(null);
    }
  }

  async function qstashRegisterAction(action: "register" | "pause" | "resume") {
    setBusyAction(`qstash_${action}`);
    try {
      const res = await fetch("/api/scheduler/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error || `QStash ${action} failed`);
        return;
      }
      toast.success(
        action === "register"
          ? `Central QStash schedule registered (${json.scheduleId} • ${json.cron})`
          : `Central QStash schedule ${action}d.`
      );
      await refresh();
    } finally {
      setBusyAction(null);
    }
  }

  async function runAction(action: string, extra?: Record<string, unknown>) {
    setBusyAction(action);
    try {
      const res = await fetch("/api/admin/automation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...(extra || {}) }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error || `Action ${action} failed`);
        return;
      }
      if (action === "run_daily") {
        toast.success(
          `Daily run processed ${json.processResult?.processedCount ?? 0} task(s), sent ${json.processResult?.reportsSent ?? 0} report(s).`
        );
      } else if (action === "run_qstash_sweep") {
        toast.success(
          `QStash sweep queued ${json.sweep?.queuedUsers ?? 0} due execution(s) (skipped ${json.sweep?.skippedDuplicateOrDone ?? 0} already done).`
        );
      } else if (action === "retry_scheduled_run") {
        toast.success("Scheduled execution retried cleanly.");
      } else if (action === "toggle_user_schedule") {
        toast.success(`User automation ${json.enabled ? "resumed" : "paused"}.`);
      } else if (action === "run_catchup") {
        toast.success(json.catchup?.reason || "Catch-up check complete.");
      } else if (action === "retry_failed_tasks") {
        toast.success(
          `Retried ${json.resetCount ?? 0} failed task(s); completed ${json.processResult?.completedCount ?? 0}.`
        );
      } else if (action === "retry_failed_reports") {
        toast.success(
          `Retried ${json.attempted ?? 0} Telegram report(s); ${json.succeeded ?? 0} delivered.`
        );
      } else {
        toast.success("Automation settings updated.");
      }
      await refresh();
      onReloadOverview();
    } finally {
      setBusyAction(null);
    }
  }

  if (loading || !data) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-emerald-500" />
      </div>
    );
  }

  const schedActive = data.scheduler.enabled && !data.scheduler.globalPaused;

  return (
    <div className="space-y-6">
      {/* Control Actions Bar */}
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Activity className="h-5 w-5 text-emerald-500" />
              Automation & Job Discovery Monitoring
            </CardTitle>
            <CardDescription>
              Real-time Vercel Cron / Worker queue state, daily discovery tasks, Telegram delivery, and source health.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              onClick={() => runAction("run_daily")}
              loading={busyAction === "run_daily"}
            >
              <Play className="h-3.5 w-3.5" /> Run Daily Discovery Manually
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => runAction("run_catchup")}
              loading={busyAction === "run_catchup"}
            >
              <RefreshCw className="h-3.5 w-3.5" /> Check Catch-up
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => runAction("retry_failed_tasks")}
              loading={busyAction === "retry_failed_tasks"}
            >
              <RotateCcw className="h-3.5 w-3.5" /> Retry Failed Tasks
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => runAction("retry_failed_reports")}
              loading={busyAction === "retry_failed_reports"}
            >
              <Send className="h-3.5 w-3.5" /> Retry Failed Reports
            </Button>
          </div>
        </CardHeader>
      </Card>

      {/* Dedicated Superadmin QStash Credentials Configuration Card */}
      <Card className="border-emerald-500/30">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-emerald-500" />
              Upstash QStash Configuration &amp; Credentials
            </CardTitle>
            <CardDescription>
              Save and rotate QSTASH_TOKEN and signing keys securely. Stored encrypted server-side with AES-256-GCM; never exposed to clients.
            </CardDescription>
          </div>
          <Badge variant={qstashCreds?.allConfigured ? "emerald" : "amber"}>
            {qstashCreds?.allConfigured ? "All Credentials Configured" : "Credentials Incomplete"}
          </Badge>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            {/* QSTASH_TOKEN */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label className="font-semibold">QSTASH_TOKEN</label>
                <Badge variant={qstashCreds?.tokenConfigured ? "emerald" : "rose"}>
                  {qstashCreds?.tokenConfigured
                    ? `Configured (${qstashCreds.tokenMasked})`
                    : "Not Set"}
                </Badge>
              </div>
              <div className="relative">
                <Input
                  type={showQstashToken ? "text" : "password"}
                  autoComplete="off"
                  placeholder={
                    qstashCreds?.tokenConfigured
                      ? "Leave blank to keep existing token"
                      : "Enter QSTASH_TOKEN"
                  }
                  value={qstashTokenInput}
                  onChange={(e) => setQstashTokenInput(e.target.value)}
                  className="pr-9"
                />
                <button
                  type="button"
                  onClick={() => setShowQstashToken((v) => !v)}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  aria-label="Toggle QSTASH_TOKEN visibility"
                >
                  {showQstashToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                Source: {qstashCreds?.tokenSource || "none"}
              </p>
            </div>

            {/* QSTASH_CURRENT_SIGNING_KEY */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label className="font-semibold">QSTASH_CURRENT_SIGNING_KEY</label>
                <Badge variant={qstashCreds?.currentKeyConfigured ? "emerald" : "rose"}>
                  {qstashCreds?.currentKeyConfigured
                    ? `Configured (${qstashCreds.currentKeyMasked})`
                    : "Not Set"}
                </Badge>
              </div>
              <div className="relative">
                <Input
                  type={showCurrentKey ? "text" : "password"}
                  autoComplete="off"
                  placeholder={
                    qstashCreds?.currentKeyConfigured
                      ? "Leave blank to keep existing key"
                      : "Enter QSTASH_CURRENT_SIGNING_KEY"
                  }
                  value={qstashCurrentKeyInput}
                  onChange={(e) => setQstashCurrentKeyInput(e.target.value)}
                  className="pr-9"
                />
                <button
                  type="button"
                  onClick={() => setShowCurrentKey((v) => !v)}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  aria-label="Toggle current signing key visibility"
                >
                  {showCurrentKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                Source: {qstashCreds?.currentKeySource || "none"}
              </p>
            </div>

            {/* QSTASH_NEXT_SIGNING_KEY */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label className="font-semibold">QSTASH_NEXT_SIGNING_KEY</label>
                <Badge variant={qstashCreds?.nextKeyConfigured ? "emerald" : "amber"}>
                  {qstashCreds?.nextKeyConfigured
                    ? `Configured (${qstashCreds.nextKeyMasked})`
                    : "Not Set"}
                </Badge>
              </div>
              <div className="relative">
                <Input
                  type={showNextKey ? "text" : "password"}
                  autoComplete="off"
                  placeholder={
                    qstashCreds?.nextKeyConfigured
                      ? "Leave blank to keep existing key"
                      : "Enter QSTASH_NEXT_SIGNING_KEY"
                  }
                  value={qstashNextKeyInput}
                  onChange={(e) => setQstashNextKeyInput(e.target.value)}
                  className="pr-9"
                />
                <button
                  type="button"
                  onClick={() => setShowNextKey((v) => !v)}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  aria-label="Toggle next signing key visibility"
                >
                  {showNextKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                Source: {qstashCreds?.nextKeySource || "none"}
              </p>
            </div>
          </div>

          {/* Live Test Connection Telemetry */}
          {(qstashTestResult || qstashHealth?.systemHealth.qstash.lastTestedAt) && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3 text-xs grid gap-2 sm:grid-cols-4">
              <div>
                <p className="text-slate-500">QStash API</p>
                <p
                  className={`font-semibold ${
                    (qstashTestResult?.qstashApi ||
                      (qstashHealth?.systemHealth.qstash.lastTestOk ? "Connected" : "Failed")) ===
                    "Connected"
                      ? "text-emerald-500"
                      : "text-rose-500"
                  }`}
                >
                  {qstashTestResult?.qstashApi ||
                    (qstashHealth?.systemHealth.qstash.lastTestOk ? "Connected" : "Failed")}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Signing Keys</p>
                <p className="font-semibold">
                  {qstashTestResult?.signingKeys ||
                    (qstashCreds?.currentKeyConfigured && qstashCreds?.nextKeyConfigured
                      ? "Configured"
                      : qstashCreds?.currentKeyConfigured
                        ? "Partial"
                        : "Missing")}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Scheduler Registration</p>
                <p className="font-semibold">
                  {qstashTestResult?.schedulerRegistration ||
                    (qstashHealth?.systemHealth.qstash.scheduleRegistered
                      ? "Registered"
                      : "Not Registered")}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Last Connection Test</p>
                <p className="font-semibold">
                  {formatRelativeDate(
                    qstashTestResult?.lastConnectionTest ||
                      qstashHealth?.systemHealth.qstash.lastTestedAt
                  )}
                </p>
              </div>
              {(qstashTestResult?.error || qstashHealth?.systemHealth.qstash.lastTestError) && (
                <p className="sm:col-span-4 text-rose-500">
                  Error:{" "}
                  {qstashTestResult?.error || qstashHealth?.systemHealth.qstash.lastTestError}
                </p>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              onClick={() => qstashCredAction("save")}
              loading={busyAction === "creds_save"}
            >
              <CheckCircle2 className="h-3.5 w-3.5" /> Save Configuration
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => qstashCredAction("update")}
              loading={busyAction === "creds_update"}
            >
              <RefreshCw className="h-3.5 w-3.5" /> Update Configuration
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => qstashCredAction("test")}
              loading={busyAction === "creds_test"}
            >
              <Zap className="h-3.5 w-3.5" /> Test Connection
            </Button>
            {!confirmClearQStash ? (
              <Button
                size="sm"
                variant="danger"
                onClick={() => setConfirmClearQStash(true)}
              >
                <Trash2 className="h-3.5 w-3.5" /> Clear Configuration
              </Button>
            ) : (
              <div className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs">
                <span className="text-rose-500 font-medium">Confirm clear DB secrets?</span>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => qstashCredAction("clear")}
                  loading={busyAction === "creds_clear"}
                >
                  Yes, Clear
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setConfirmClearQStash(false)}
                >
                  Cancel
                </Button>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Upstash QStash Central Scheduler & Per-User Execution Monitoring */}
      {qstashHealth && (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            {/* QStash System Health */}
            <Card className="border-emerald-500/20">
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <Zap className="h-4 w-4 text-emerald-500" />
                    Upstash QStash Central Scheduler
                  </CardTitle>
                  <CardDescription>
                    Every-minute central trigger evaluating per-user local times & timezones.
                  </CardDescription>
                </div>
                <Badge
                  variant={
                    qstashHealth.systemHealth.qstash.qstashConnected &&
                    qstashHealth.systemHealth.qstash.scheduleRegistered &&
                    !qstashHealth.systemHealth.qstash.isPaused
                      ? "emerald"
                      : qstashHealth.systemHealth.qstash.envConfigured
                        ? "amber"
                        : "rose"
                  }
                >
                  {qstashHealth.systemHealth.qstash.scheduleRegistered
                    ? qstashHealth.systemHealth.qstash.isPaused
                      ? "QStash Paused"
                      : "QStash Active"
                    : qstashHealth.systemHealth.qstash.envConfigured
                      ? "Schedule Not Registered"
                      : "Keys Missing"}
                </Badge>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                  <p>
                    QStash API:{" "}
                    <strong>
                      {qstashHealth.systemHealth.qstash.qstashConnected
                        ? "Connected"
                        : qstashHealth.systemHealth.qstash.hasToken
                          ? "Token Set (Error/Unreachable)"
                          : "Missing QSTASH_TOKEN"}
                    </strong>{" "}
                    • Signing Keys:{" "}
                    <strong>
                      {qstashHealth.systemHealth.qstash.hasSigningKeys ? "Configured" : "Missing"}
                    </strong>
                  </p>
                  <p>
                    Supabase DB:{" "}
                    <strong>
                      {qstashHealth.systemHealth.supabaseConnected ? "Connected" : "Error"}
                    </strong>
                    {" • "}Schedule ID:{" "}
                    <span className="font-mono">
                      {qstashHealth.systemHealth.qstash.scheduleId || "Not registered"}
                    </span>{" "}
                    ({qstashHealth.systemHealth.qstash.cron})
                  </p>
                  <p>
                    Last Heartbeat:{" "}
                    <strong>
                      {formatRelativeDate(qstashHealth.systemHealth.lastHeartbeat?.last_triggered_at)}
                    </strong>{" "}
                    {qstashHealth.systemHealth.lastHeartbeat
                      ? `(${qstashHealth.systemHealth.lastHeartbeat.status} • queued ${qstashHealth.systemHealth.lastHeartbeat.queued_users})`
                      : ""}
                  </p>
                  <p>
                    Last QStash Trigger:{" "}
                    <strong>{formatRelativeDate(qstashHealth.systemHealth.qstash.lastScheduleTime)}</strong>
                    {" • "}Next Trigger:{" "}
                    <strong>{formatRelativeDate(qstashHealth.systemHealth.qstash.nextScheduleTime)}</strong>
                  </p>
                  {qstashHealth.systemHealth.qstash.qstashError && (
                    <p className="text-rose-500">QStash Error: {qstashHealth.systemHealth.qstash.qstashError}</p>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    onClick={() => qstashRegisterAction("register")}
                    loading={busyAction === "qstash_register"}
                  >
                    <Zap className="h-3.5 w-3.5" /> Register / Sync Central QStash Schedule
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => runAction("run_qstash_sweep")}
                    loading={busyAction === "run_qstash_sweep"}
                  >
                    <Play className="h-3.5 w-3.5" /> Run Scheduler Sweep
                  </Button>
                  <Button
                    size="sm"
                    variant={qstashHealth.systemHealth.qstash.isPaused ? "outline" : "danger"}
                    onClick={() =>
                      qstashRegisterAction(qstashHealth.systemHealth.qstash.isPaused ? "resume" : "pause")
                    }
                    loading={busyAction === "qstash_pause" || busyAction === "qstash_resume"}
                  >
                    {qstashHealth.systemHealth.qstash.isPaused ? "Resume QStash" : "Pause QStash"}
                  </Button>
                </div>
              </CardContent>
            </Card>

            {/* QStash Execution Statistics */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">QStash Execution Statistics (Today)</CardTitle>
                <CardDescription>
                  Verified user runs triggered by QStash across all configured timezones.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                {[
                  ["Executions Today", qstashHealth.executionStats.totalToday],
                  ["Completed", qstashHealth.executionStats.completed],
                  ["Failed", qstashHealth.executionStats.failed],
                  ["Pending", qstashHealth.executionStats.pending],
                  ["Running", qstashHealth.executionStats.running],
                  ["Jobs Discovered", qstashHealth.executionStats.totalJobsDiscoveredToday],
                  ["Apps Submitted", qstashHealth.executionStats.totalAppsSubmittedToday],
                ].map(([label, val]) => (
                  <div key={String(label)} className="rounded-xl border border-slate-200 dark:border-slate-800 p-2.5">
                    <p className="text-slate-500">{label}</p>
                    <p className="text-lg font-bold mt-0.5">{val}</p>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>

          {/* User Execution Management Table */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">User Execution Management ({qstashHealth.userSchedules.length})</CardTitle>
              <CardDescription>
                Inspect individual user schedules, timezones, and daily execution results.
              </CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              {qstashHealth.userSchedules.length === 0 ? (
                <p className="text-xs text-slate-500 py-3">
                  No user schedules registered yet. Users appear after completing onboarding or saving Automation Settings.
                </p>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="p-2.5">User</th>
                      <th className="p-2.5">Schedule / Timezone</th>
                      <th className="p-2.5">Last / Next Execution</th>
                      <th className="p-2.5">Latest Status</th>
                      <th className="p-2.5 text-right">Admin Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {qstashHealth.userSchedules.map((us) => (
                      <tr key={us.id}>
                        <td className="p-2.5">
                          <p className="font-semibold">{us.user_name}</p>
                          <p className="text-slate-500">{us.user_email}</p>
                        </td>
                        <td className="p-2.5 font-mono">
                          {us.scheduled_time} • {us.timezone}
                        </td>
                        <td className="p-2.5">
                          <p>Last: {formatRelativeDate(us.last_run_at)}</p>
                          <p className="text-slate-500">Next: {formatRelativeDate(us.next_run_at)}</p>
                        </td>
                        <td className="p-2.5">
                          <Badge
                            variant={
                              !us.enabled
                                ? "slate"
                                : us.latest_status === "completed"
                                  ? "emerald"
                                  : us.latest_status === "failed"
                                    ? "rose"
                                    : "amber"
                            }
                          >
                            {us.enabled ? us.latest_status : "paused"}
                          </Badge>
                          {us.latest_error && (
                            <p className="text-[11px] text-rose-500 max-w-xs truncate mt-0.5">
                              {us.latest_error}
                            </p>
                          )}
                        </td>
                        <td className="p-2.5 text-right space-x-1.5 whitespace-nowrap">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              runAction("toggle_user_schedule", {
                                userId: us.user_id,
                                enabled: !us.enabled,
                              })
                            }
                          >
                            {us.enabled ? "Pause" : "Resume"}
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => runAction("run_qstash_sweep", { userId: us.user_id })}
                          >
                            Run Now
                          </Button>
                          {us.latest_status === "failed" && us.latest_run_id && (
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={() =>
                                runAction("retry_scheduled_run", { executionId: us.latest_run_id })
                              }
                            >
                              Retry
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setInspectedUserId(us.user_id)}
                          >
                            Logs
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* User Execution Log Inspector Modal */}
      {inspectedUserId && qstashHealth && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <Card className="w-full max-w-2xl max-h-[85vh] overflow-y-auto">
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle className="text-base">Scheduled Execution Logs</CardTitle>
                <CardDescription>Step-by-step telemetry from job_execution_logs</CardDescription>
              </div>
              <button type="button" onClick={() => setInspectedUserId(null)}>
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {qstashHealth.logs.filter((l) => l.user_id === inspectedUserId).length === 0 ? (
                <p className="text-slate-500">No execution logs recorded for this user yet.</p>
              ) : (
                qstashHealth.logs
                  .filter((l) => l.user_id === inspectedUserId)
                  .map((l) => (
                    <div
                      key={l.id}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 space-y-0.5"
                    >
                      <div className="flex justify-between">
                        <span className="font-mono font-semibold text-emerald-500">
                          {l.event_type}
                        </span>
                        <span className="text-slate-500">{formatRelativeDate(l.created_at)}</span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300">{l.message}</p>
                    </div>
                  ))
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Top 3 Monitoring Cards */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Scheduler */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-base flex items-center gap-1.5">
                <Clock className="h-4 w-4 text-emerald-500" /> Scheduler
              </CardTitle>
              <CardDescription>Vercel Cron & Catch-up configuration</CardDescription>
            </div>
            <Badge variant={schedActive ? "emerald" : "rose"}>
              {schedActive ? "Active" : "Paused"}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-1">
              <p>
                Schedule: <strong>Daily at {data.scheduler.time} ({data.scheduler.timezone})</strong>
              </p>
              <p>
                Next Execution: <strong>{formatRelativeDate(data.scheduler.nextScheduledRunAt)}</strong>
              </p>
              <p>
                Last Execution: <strong>{formatRelativeDate(data.scheduler.lastRun?.started_at)}</strong>{" "}
                {data.scheduler.lastRun ? `(${data.scheduler.lastRun.status})` : ""}
              </p>
              <p>
                Last Successful Run:{" "}
                <strong>{formatRelativeDate(data.scheduler.lastSuccessfulRun?.completed_at)}</strong>
              </p>
              {data.scheduler.lastError && (
                <p className="text-rose-500">Last Error: {data.scheduler.lastError}</p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="font-medium">Daily Time</label>
                <Input type="time" value={schedTime} onChange={(e) => setSchedTime(e.target.value)} />
              </div>
              <div className="space-y-1">
                <label className="font-medium">Timezone</label>
                <Input value={schedTz} onChange={(e) => setSchedTz(e.target.value)} />
              </div>
            </div>

            <div className="flex items-center justify-between">
              <span>Catch-up Missed Runs Automatically</span>
              <Switch checked={catchupEnabled} onCheckedChange={setCatchupEnabled} />
            </div>

            <div className="flex gap-2">
              <Button
                size="sm"
                className="flex-1"
                onClick={() =>
                  runAction("save_schedule", {
                    time: schedTime,
                    timezone: schedTz,
                    catchup_enabled: catchupEnabled,
                  })
                }
                loading={busyAction === "save_schedule"}
              >
                Save Schedule
              </Button>
              <Button
                size="sm"
                variant={schedActive ? "danger" : "secondary"}
                onClick={() => runAction("toggle_pause", { enabled: !data.scheduler.enabled })}
                loading={busyAction === "toggle_pause"}
              >
                {data.scheduler.enabled ? "Pause Cron" : "Resume Cron"}
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Job Discovery Metrics */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Job Discovery Queue (Today)</CardTitle>
            <CardDescription>Per-user durable queue counts & discoveries</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-2.5 text-xs">
            {[
              ["Eligible Active Users", data.discovery.totalEligibleUsers],
              ["Processed Today", data.discovery.usersProcessedToday],
              ["Tasks Pending", data.discovery.tasksPending],
              ["Tasks Processing", data.discovery.tasksProcessing],
              ["Tasks Completed", data.discovery.tasksCompleted],
              ["Retry Scheduled", data.discovery.tasksRetryScheduled],
              ["Tasks Failed", data.discovery.tasksFailed],
              ["Needs Setup", data.discovery.needsSetup],
              ["Total Matched Today", data.discovery.jobsDiscoveredToday],
              ["Relevant (50%+)", data.discovery.relevantJobsToday],
            ].map(([label, val]) => (
              <div key={String(label)} className="rounded-xl border border-slate-200 dark:border-slate-800 p-2.5">
                <p className="text-slate-500">{label}</p>
                <p className="text-lg font-bold mt-0.5">{val}</p>
              </div>
            ))}
          </CardContent>
        </Card>

        {/* Telegram Reports Metrics */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Telegram Daily Reports</CardTitle>
            <CardDescription>Automated report delivery & failures</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2.5">
              {[
                ["Generated Today", data.reports.generatedToday],
                ["Sent Today", data.reports.sentToday],
                ["Pending / No Bot", data.reports.pendingToday],
                ["Failed Today", data.reports.failedToday],
              ].map(([label, val]) => (
                <div key={String(label)} className="rounded-xl border border-slate-200 dark:border-slate-800 p-2.5">
                  <p className="text-slate-500">{label}</p>
                  <p className="text-lg font-bold mt-0.5">{val}</p>
                </div>
              ))}
            </div>
            <p className="text-slate-500">
              Last Successful Delivery:{" "}
              <strong className="text-slate-800 dark:text-slate-200">
                {formatRelativeDate(data.reports.lastSuccessfulDelivery)}
              </strong>
            </p>
            {data.reports.failedDeliveries.length > 0 && (
              <div className="rounded-xl border border-rose-500/20 bg-rose-500/5 p-2.5 space-y-1 max-h-32 overflow-y-auto">
                <p className="font-semibold text-rose-500">Recent Failed Deliveries:</p>
                {data.reports.failedDeliveries.map((fd) => (
                  <p key={fd.id} className="text-[11px]">
                    {fd.user_email}: {fd.error_message || "Failed"}
                  </p>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Matching Weights Configuration & Job Source Health */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-1.5">
              <Sliders className="h-4 w-4 text-emerald-500" /> AI Relevance Scoring Weights
            </CardTitle>
            <CardDescription>
              Adjust factor weights (automatically normalized to 100% during scoring).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {[
                ["skills", "Skills (%)"],
                ["title", "Job Title (%)"],
                ["experience", "Experience (%)"],
                ["description", "Description (%)"],
                ["location", "Location (%)"],
                ["education", "Education (%)"],
                ["salary_employment", "Salary/Type (%)"],
              ].map(([key, label]) => (
                <div key={key} className="space-y-1">
                  <label className="font-medium">{label}</label>
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    value={weights[key as keyof typeof weights]}
                    onChange={(e) =>
                      setWeights((w) => ({ ...w, [key]: Number(e.target.value) }))
                    }
                  />
                </div>
              ))}
            </div>
            <Button
              size="sm"
              onClick={() => runAction("save_weights", { weights })}
              loading={busyAction === "save_weights"}
            >
              Save Scoring Weights
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Source Adapter Health & Fetch Stats</CardTitle>
            <CardDescription>Availability, last fetch counts, and failure tracking</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 max-h-64 overflow-y-auto text-xs">
            {data.jobSources.map((src) => (
              <div
                key={src.source_key}
                className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 p-2.5"
              >
                <div className="min-w-0 pr-2">
                  <p className="font-semibold">{src.display_name}</p>
                  <p className="text-slate-500 truncate">
                    Last sync: {formatRelativeDate(src.last_sync_at)} • Last count:{" "}
                    {src.last_job_count ?? 0}
                    {src.last_error ? ` • Error: ${src.last_error}` : ""}
                  </p>
                </div>
                <Badge
                  variant={
                    !src.enabled
                      ? "slate"
                      : src.health_status === "down" || src.health_status === "rate_limited"
                        ? "rose"
                        : src.health_status === "degraded"
                          ? "amber"
                          : "emerald"
                  }
                >
                  {src.enabled ? src.health_status || "healthy" : "disabled"}
                </Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {/* Discovery Task History + User Filter */}
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base">Discovery Task Logs & Per-User History</CardTitle>
            <CardDescription>Inspect individual user discovery executions, counts, and Telegram status.</CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Select
              className="w-60"
              value={filterUserId}
              onChange={(e) => setFilterUserId(e.target.value)}
            >
              <option value="">All Users</option>
              {data.usersList.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name || u.email} ({u.email})
                </option>
              ))}
            </Select>
            <Button size="sm" variant="outline" onClick={refresh}>
              Refresh
            </Button>
          </div>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {data.tasks.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">No discovery tasks recorded yet.</p>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="p-2.5">User</th>
                  <th className="p-2.5">Trigger</th>
                  <th className="p-2.5">Status</th>
                  <th className="p-2.5">Discovered / Relevant</th>
                  <th className="p-2.5">Telegram Report</th>
                  <th className="p-2.5">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {data.tasks.map((t) => (
                  <tr key={t.id}>
                    <td className="p-2.5">
                      <p className="font-semibold">{t.user_name}</p>
                      <p className="text-slate-500">{t.user_email}</p>
                    </td>
                    <td className="p-2.5 capitalize">{t.trigger_source.replace(/_/g, " ")}</td>
                    <td className="p-2.5">
                      <Badge
                        variant={
                          t.status === "completed"
                            ? "emerald"
                            : t.status === "failed"
                              ? "rose"
                              : "amber"
                        }
                      >
                        {t.status}
                      </Badge>
                      {t.error_message && (
                        <p className="text-[11px] text-rose-500 mt-0.5 max-w-xs truncate">
                          {t.error_message}
                        </p>
                      )}
                    </td>
                    <td className="p-2.5">
                      <strong>{t.relevant_count}</strong> relevant / {t.discovered_count} scanned (
                      {t.dream_count} dream)
                    </td>
                    <td className="p-2.5">
                      <Badge variant={t.report_sent ? "emerald" : t.report_error ? "rose" : "slate"}>
                        {t.report_sent ? "Sent" : t.report_error ? "Failed/Skipped" : "N/A"}
                      </Badge>
                    </td>
                    <td className="p-2.5 text-slate-500">{formatRelativeDate(t.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
