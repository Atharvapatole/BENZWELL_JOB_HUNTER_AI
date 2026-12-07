"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Clock,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  Sliders,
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

export function AutomationMonitoringPanel({
  onReloadOverview,
}: {
  onReloadOverview: () => void;
}) {
  const [data, setData] = useState<AutomationMonitoringData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [filterUserId, setFilterUserId] = useState("");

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
    const res = await fetch(`/api/admin/automation${qs}`, { cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as AutomationMonitoringData;
  }, []);

  const refresh = useCallback(async () => {
    const snap = await fetchSnapshot(filterUserId);
    if (snap) {
      setData(snap);
      setSchedTime(snap.scheduler.time || "08:00");
      setSchedTz(snap.scheduler.timezone || "Asia/Kolkata");
      setCatchupEnabled(snap.scheduler.catchup_enabled);
      setWeights(snap.matchingWeights);
    }
    setLoading(false);
  }, [fetchSnapshot, filterUserId]);

  useEffect(() => {
    let active = true;
    fetchSnapshot(filterUserId)
      .then((snap) => {
        if (!active || !snap) return;
        setData(snap);
        setSchedTime(snap.scheduler.time || "08:00");
        setSchedTz(snap.scheduler.timezone || "Asia/Kolkata");
        setCatchupEnabled(snap.scheduler.catchup_enabled);
        setWeights(snap.matchingWeights);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchSnapshot, filterUserId]);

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
