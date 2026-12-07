"use client";

import React, { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Download, ExternalLink, FileText, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Select, Switch, Textarea } from "@/components/ui/primitives";
import { formatRelativeDate } from "@/lib/utils";
import type { DashboardOverviewData } from "./overview-panel";

export function ResumeStudioPanel({
  resumes,
  onRefresh,
}: {
  resumes: DashboardOverviewData["resumes"];
  onRefresh: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function handleUpload(file: File) {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/resumes/upload", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Upload failed");
        return;
      }
      toast.success("New resume uploaded & structured!");
      onRefresh();
    } finally {
      setUploading(false);
    }
  }

  async function handleDownloadSigned(id: string) {
    setBusyId(id);
    try {
      const res = await fetch(`/api/resumes/${id}`);
      const data = await res.json();
      if (!res.ok || !data.signedUrl) {
        toast.error(data.error || "Unable to generate secure signed download link.");
        return;
      }
      window.open(data.signedUrl, "_blank", "noopener,noreferrer");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(id: string) {
    if (!window.confirm("Delete this resume from your private storage?")) return;
    setBusyId(id);
    try {
      const res = await fetch(`/api/resumes/${id}`, { method: "DELETE" });
      if (!res.ok) {
        const d = await res.json();
        toast.error(d.error || "Delete failed");
        return;
      }
      toast.success("Resume deleted.");
      onRefresh();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Resume Studio</CardTitle>
            <CardDescription>
              Upload PDF/DOCX base resumes. Stored privately with user-isolated signed access.
            </CardDescription>
          </div>
          <div>
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.docx"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleUpload(f);
              }}
            />
            <Button onClick={() => fileRef.current?.click()} loading={uploading}>
              <Upload className="h-4 w-4" /> Upload New Resume
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {resumes.length === 0 ? (
            <p className="text-sm text-slate-500">No resumes uploaded yet.</p>
          ) : (
            resumes.map((r) => {
              const sr = r.structured_resume as { skills?: string[]; summary?: string; full_name?: string };
              return (
                <div
                  key={r.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <FileText className="h-4 w-4 text-emerald-500" />
                      <span className="font-semibold text-sm">{r.file_name}</span>
                      {r.is_primary && <Badge variant="emerald">Primary</Badge>}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-slate-500">{formatRelativeDate(r.created_at)}</span>
                      <Button
                        size="sm"
                        variant="outline"
                        loading={busyId === r.id}
                        onClick={() => handleDownloadSigned(r.id)}
                      >
                        <Download className="h-3.5 w-3.5" /> View / Download
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        loading={busyId === r.id}
                        onClick={() => handleDelete(r.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                  {sr?.summary && <p className="text-xs text-slate-600 dark:text-slate-300">{sr.summary}</p>}
                  {sr?.skills && sr.skills.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {sr.skills.map((s) => (
                        <Badge key={s} variant="slate">{s}</Badge>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </CardContent>
      </Card>
    </div>
  );
}

const COMMON_TIMEZONES = [
  "Asia/Kolkata",
  "UTC",
  "America/New_York",
  "America/Los_Angeles",
  "America/Chicago",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Singapore",
  "Asia/Dubai",
  "Australia/Sydney",
];

export function AutomationSettingsPanel({
  preferences,
  schedulerInfo,
  scheduledRuns = [],
  stats,
  onSave,
}: {
  preferences: DashboardOverviewData["preferences"];
  schedulerInfo?: DashboardOverviewData["schedulerInfo"];
  scheduledRuns?: NonNullable<DashboardOverviewData["scheduledRuns"]>;
  stats?: DashboardOverviewData["stats"];
  onSave: (patch: Record<string, unknown>) => Promise<void>;
}) {
  const [agentActive, setAgentActive] = useState(preferences?.agent_active ?? false);
  const [autoSearch, setAutoSearch] = useState(preferences?.auto_search_enabled ?? true);
  const [autoPrepare, setAutoPrepare] = useState(preferences?.auto_prepare_enabled ?? true);
  const [autoApply, setAutoApply] = useState(preferences?.auto_apply_enabled ?? false);
  const [dailyLimit, setDailyLimit] = useState(preferences?.daily_application_limit ?? 10);
  const [minScore, setMinScore] = useState(preferences?.min_match_score ?? 65);
  const [scheduleTime, setScheduleTime] = useState(
    schedulerInfo?.time || preferences?.search_schedule_time || "08:00"
  );
  const [timezone, setTimezone] = useState(
    schedulerInfo?.timezone || preferences?.preferred_timezone || "Asia/Kolkata"
  );
  const [titlesText, setTitlesText] = useState((preferences?.job_titles || []).join(", "));
  const [skillsText, setSkillsText] = useState((preferences?.skills || []).join(", "));
  const [excludedText, setExcludedText] = useState((preferences?.excluded_companies || []).join(", "));
  const [saving, setSaving] = useState(false);

  const scheduleStatus = schedulerInfo?.status || (agentActive && autoSearch ? "Scheduled" : "Paused");
  const lastCompletedRun = scheduledRuns.find((r) => r.status === "completed") || null;

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave({
        agent_active: agentActive,
        auto_search_enabled: autoSearch,
        auto_prepare_enabled: autoPrepare,
        auto_apply_enabled: autoApply,
        daily_application_limit: dailyLimit,
        min_match_score: minScore,
        search_schedule_time: scheduleTime,
        preferred_timezone: timezone,
        job_titles: titlesText.split(",").map((s) => s.trim()).filter(Boolean),
        skills: skillsText.split(",").map((s) => s.trim()).filter(Boolean),
        excluded_companies: excludedText.split(",").map((s) => s.trim()).filter(Boolean),
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Live Daily Automation Telemetry Card */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Daily Scheduled Automation Status</CardTitle>
            <CardDescription>
              Powered by Upstash QStash central scheduling—runs daily at your chosen time even when logged out.
            </CardDescription>
          </div>
          <Badge
            variant={
              scheduleStatus === "Completed" || scheduleStatus === "Scheduled"
                ? "emerald"
                : scheduleStatus === "Failed"
                  ? "rose"
                  : "amber"
            }
          >
            {scheduleStatus}
          </Badge>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
              <p className="text-slate-500">Automation State</p>
              <p className="font-bold text-sm mt-1">
                {schedulerInfo?.enabled ? "ON (Daily)" : "OFF / Paused"}
              </p>
              <p className="text-slate-500 mt-0.5">
                {scheduleTime} ({timezone})
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
              <p className="text-slate-500">Next Scheduled Execution</p>
              <p className="font-bold text-sm mt-1">
                {schedulerInfo?.enabled && schedulerInfo?.nextScheduledRunAt
                  ? new Date(schedulerInfo.nextScheduledRunAt).toLocaleString("en-IN", {
                      timeZone: timezone || "Asia/Kolkata",
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })
                  : "Paused"}
              </p>
              <p className="text-slate-500 mt-0.5">
                {schedulerInfo?.nextScheduledRunAt
                  ? formatRelativeDate(schedulerInfo.nextScheduledRunAt)
                  : "Enable agent to schedule"}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
              <p className="text-slate-500">Last Successful Run</p>
              <p className="font-bold text-sm mt-1">
                {lastCompletedRun?.completed_at
                  ? formatRelativeDate(lastCompletedRun.completed_at)
                  : schedulerInfo?.lastRunAt
                    ? formatRelativeDate(schedulerInfo.lastRunAt)
                    : "Not run yet"}
              </p>
              <p className="text-slate-500 mt-0.5">
                Status: {scheduledRuns[0]?.status || scheduleStatus}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
              <p className="text-slate-500">Today&apos;s Results</p>
              <p className="font-bold text-sm mt-1">
                {stats?.jobsDiscoveredToday ?? 0} jobs • {stats?.applicationsToday ?? 0} applied
              </p>
              <p className="text-slate-500 mt-0.5">From verified DB records</p>
            </div>
          </div>

          {scheduledRuns.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="p-2.5">Date</th>
                    <th className="p-2.5">Status</th>
                    <th className="p-2.5">Discovered / Relevant</th>
                    <th className="p-2.5">Submitted</th>
                    <th className="p-2.5">Telegram</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {scheduledRuns.slice(0, 5).map((run) => (
                    <tr key={run.id}>
                      <td className="p-2.5 font-mono">{run.execution_date}</td>
                      <td className="p-2.5">
                        <Badge
                          variant={
                            run.status === "completed"
                              ? "emerald"
                              : run.status === "failed"
                                ? "rose"
                                : "amber"
                          }
                        >
                          {run.status}
                        </Badge>
                      </td>
                      <td className="p-2.5">
                        {run.jobs_discovered} found / <strong>{run.relevant_jobs}</strong> qualifying
                      </td>
                      <td className="p-2.5">{run.applications_submitted}</td>
                      <td className="p-2.5">
                        {run.telegram_report_sent ? "Delivered" : "Pending/Skipped"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Automation & Search Preferences</CardTitle>
          <CardDescription>
            Configure your exact local daily search time, timezone, match thresholds, application limits, and consent.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSave} className="space-y-4">
            <div className="space-y-3">
              {[
                ["AI Job Hunter Active", "Master switch for daily scheduled discovery and reporting", agentActive, setAgentActive],
                ["Automatic Discovery", "Search authorized job APIs and dream company boards daily", autoSearch, setAutoSearch],
                ["Automatic Document Preparation", "Generate tailored PDF resumes and cover letters", autoPrepare, setAutoPrepare],
                ["Automatic Application Submission", "Submit eligible applications automatically where supported & permitted", autoApply, setAutoApply],
              ].map(([label, desc, val, setter]) => (
                <div
                  key={String(label)}
                  className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 p-3.5"
                >
                  <div>
                    <p className="text-sm font-semibold">{String(label)}</p>
                    <p className="text-xs text-slate-500">{String(desc)}</p>
                  </div>
                  <Switch
                    checked={Boolean(val)}
                    onCheckedChange={setter as (v: boolean) => void}
                  />
                </div>
              ))}
            </div>

            <div className="grid gap-4 sm:grid-cols-4">
              <div className="space-y-1">
                <label className="text-xs font-medium">Daily App Limit</label>
                <Select value={String(dailyLimit)} onChange={(e) => setDailyLimit(Number(e.target.value))}>
                  <option value="5">5 / day</option>
                  <option value="10">10 / day</option>
                  <option value="20">20 / day</option>
                  <option value="25">25 / day</option>
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Min Match Score (%)</label>
                <Input
                  type="number"
                  min={0}
                  max={100}
                  value={minScore}
                  onChange={(e) => setMinScore(Number(e.target.value))}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Daily Search Time</label>
                <Input type="time" value={scheduleTime} onChange={(e) => setScheduleTime(e.target.value)} />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">IANA Timezone</label>
                <Select
                  value={COMMON_TIMEZONES.includes(timezone) ? timezone : "__custom"}
                  onChange={(e) => {
                    if (e.target.value !== "__custom") setTimezone(e.target.value);
                  }}
                >
                  {COMMON_TIMEZONES.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                  {!COMMON_TIMEZONES.includes(timezone) && (
                    <option value="__custom">{timezone}</option>
                  )}
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium">Target Job Titles (comma separated)</label>
              <Input value={titlesText} onChange={(e) => setTitlesText(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium">Target Skills (comma separated)</label>
              <Textarea value={skillsText} onChange={(e) => setSkillsText(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium">Excluded Companies (comma separated)</label>
              <Input value={excludedText} onChange={(e) => setExcludedText(e.target.value)} />
            </div>

            <Button type="submit" loading={saving}>Save Automation Settings</Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

export function AiUsagePanel({
  usage,
}: {
  usage: Array<{
    id: string;
    provider: string;
    model: string;
    operation: string;
    input_tokens: number;
    output_tokens: number;
    latency_ms: number;
    success: boolean;
    created_at: string;
  }>;
}) {
  const totalTokens = usage.reduce((acc, u) => acc + u.input_tokens + u.output_tokens, 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle>AI Usage & Quotas</CardTitle>
        <CardDescription>
          Real token and provider request telemetry ({usage.length} requests • {totalTokens.toLocaleString()} tokens recorded).
        </CardDescription>
      </CardHeader>
      <CardContent>
        {usage.length === 0 ? (
          <p className="text-sm text-slate-500">No AI operations recorded for your account yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="p-3">Operation</th>
                  <th className="p-3">Provider / Model</th>
                  <th className="p-3">Tokens</th>
                  <th className="p-3">Latency</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {usage.map((u) => (
                  <tr key={u.id}>
                    <td className="p-3 font-medium">{u.operation}</td>
                    <td className="p-3 font-mono">{u.provider} / {u.model}</td>
                    <td className="p-3">{u.input_tokens + u.output_tokens}</td>
                    <td className="p-3">{u.latency_ms}ms</td>
                    <td className="p-3">
                      <Badge variant={u.success ? "emerald" : "rose"}>
                        {u.success ? "OK" : "Error"}
                      </Badge>
                    </td>
                    <td className="p-3 text-slate-500">{formatRelativeDate(u.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function AccountSettingsPanel({
  profile,
  onRefresh,
}: {
  profile: DashboardOverviewData["profile"];
  onRefresh: () => void;
}) {
  const router = useRouter();
  const [fullName, setFullName] = useState(profile?.full_name || "");
  const [mobile, setMobile] = useState(profile?.mobile || "");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/account", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ full_name: fullName, mobile }),
      });
      if (res.ok) {
        toast.success("Profile updated.");
        onRefresh();
      } else {
        toast.error("Failed to update profile.");
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteAccount() {
    if (!window.confirm("Permanently delete your BENZWELL AI account, resumes, and application records?")) {
      return;
    }
    setDeleting(true);
    try {
      const res = await fetch("/api/account", { method: "DELETE" });
      if (res.ok) {
        toast.success("Account deleted.");
        router.push("/");
        router.refresh();
      } else {
        const d = await res.json();
        toast.error(d.error || "Deletion failed.");
      }
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Profile Details</CardTitle>
          <CardDescription>Manage your contact identity used for applications.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSave} className="space-y-4 max-w-md">
            <div className="space-y-1">
              <label className="text-xs font-medium">Full Name</label>
              <Input value={fullName} onChange={(e) => setFullName(e.target.value)} required />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">Email</label>
              <Input value={profile?.email || ""} disabled />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">Mobile Number</label>
              <Input value={mobile} onChange={(e) => setMobile(e.target.value)} />
            </div>
            <Button type="submit" loading={saving}>Save Profile</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Privacy, Data Export & Account Deletion</CardTitle>
          <CardDescription>Download your complete dataset or permanently delete your account.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3">
          <a href="/api/account">
            <Button variant="outline">
              <Download className="h-4 w-4" /> Export All Data (JSON)
            </Button>
          </a>
          <Link href="/onboarding">
            <Button variant="secondary">
              Re-open Onboarding Wizard <ExternalLink className="h-3.5 w-3.5" />
            </Button>
          </Link>
          <Button variant="danger" onClick={handleDeleteAccount} loading={deleting}>
            <Trash2 className="h-4 w-4" /> Delete Account Permanently
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
