"use client";

import React from "react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from "recharts";
import {
  Bot,
  Briefcase,
  Building2,
  CheckCircle2,
  Clock,
  FileText,
  Play,
  Send,
  Sparkles,
  Target,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/primitives";
import { formatRelativeDate } from "@/lib/utils";
import type { DashboardTab } from "./dashboard-shell";

export interface DashboardOverviewData {
  profile: {
    full_name: string;
    email: string;
    mobile: string;
    role: string;
    onboarding_completed: boolean;
  } | null;
  preferences: {
    agent_active: boolean;
    auto_search_enabled: boolean;
    auto_prepare_enabled: boolean;
    auto_apply_enabled: boolean;
    daily_application_limit: number;
    min_match_score: number;
    job_titles: string[];
    skills: string[];
    dream_companies: string[];
    priority_companies: string[];
    search_only_dream_companies: boolean;
    excluded_companies: string[];
    preferred_timezone: string;
    search_schedule_time: string;
    last_run_at: string | null;
    next_run_at: string | null;
    remote_preference: string;
    experience_level: string;
  } | null;
  resumes: Array<{
    id: string;
    file_name: string;
    created_at: string;
    is_primary: boolean;
    structured_resume: Record<string, unknown>;
  }>;
  topMatches: Array<{
    id: string;
    job_id: string;
    match_score: number;
    is_dream_company: boolean;
    job: { title: string; company: string; location: string; application_url: string };
  }>;
  telegram: {
    connected: boolean;
    telegram_username: string | null;
  } | null;
  tasks: Array<{
    id: string;
    task_type: string;
    status: string;
    created_at: string;
    completed_at: string | null;
    error_message: string | null;
    result_data: Record<string, unknown>;
  }>;
  stats: {
    jobsDiscoveredToday: number;
    totalMatchedJobs: number;
    highMatchJobs: number;
    dreamCompanyJobs: number;
    applicationsToday: number;
    totalApplications: number;
    appliedCount: number;
    pendingApproval: number;
    interviewsCount: number;
    manualRequiredCount: number;
  };
  chartSeries: Array<{ day: string; discovered: number; applied: number }>;
  schedulerInfo?: {
    enabled: boolean;
    time: string;
    timezone: string;
    nextScheduledRunAt: string;
    lastRunAt?: string | null;
    status?: "Scheduled" | "Running" | "Completed" | "Failed" | "Paused";
  };
  userSchedule?: {
    enabled: boolean;
    scheduled_time: string;
    timezone: string;
    next_run_at: string | null;
    last_run_at: string | null;
  } | null;
  scheduledRuns?: Array<{
    id: string;
    execution_date: string;
    status: "pending" | "running" | "completed" | "failed";
    trigger_source: string;
    started_at: string | null;
    completed_at: string | null;
    jobs_discovered: number;
    relevant_jobs: number;
    applications_submitted: number;
    telegram_report_sent: boolean;
    error_message: string | null;
    retry_count: number;
    created_at: string;
  }>;
}

export function OverviewPanel({
  data,
  runningDiscovery,
  onRunDiscovery,
  onNavigate,
}: {
  data: DashboardOverviewData;
  runningDiscovery: boolean;
  onRunDiscovery: () => void;
  onNavigate: (tab: DashboardTab) => void;
}) {
  const { stats, profile, preferences, resumes, telegram, tasks, chartSeries } = data;

  const statCards = [
    { label: "Jobs Discovered Today", value: stats.jobsDiscoveredToday, sub: `${stats.totalMatchedJobs} total matched`, icon: Target },
    { label: "High-Match Roles (80%+)", value: stats.highMatchJobs, sub: `${stats.dreamCompanyJobs} dream company`, icon: Sparkles },
    { label: "Applied Today", value: `${stats.applicationsToday}/${preferences?.daily_application_limit ?? 10}`, sub: `${stats.appliedCount} total applied`, icon: CheckCircle2 },
    { label: "Awaiting Approval", value: stats.pendingApproval, sub: `${stats.interviewsCount} interviews`, icon: Briefcase },
  ];

  return (
    <div className="space-y-6">
      {/* Hero Banner */}
      <div className="rounded-2xl border border-emerald-500/25 bg-gradient-to-br from-emerald-500/10 via-white to-teal-500/5 dark:from-emerald-950/50 dark:via-[#0B1324] dark:to-teal-950/30 p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5">
            <h2 className="text-2xl font-bold tracking-tight">
              Welcome back, {profile?.full_name || "Job Hunter"}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Targeting{" "}
              <span className="font-semibold text-emerald-500">
                {preferences?.job_titles?.slice(0, 3).join(", ") || "your preferred roles"}
              </span>
              {preferences?.dream_companies?.length
                ? ` • Dream companies: ${preferences.dream_companies.slice(0, 4).join(", ")}`
                : ""}
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              <Badge variant={resumes.length > 0 ? "emerald" : "amber"}>
                <FileText className="h-3 w-3" />
                {resumes.length > 0 ? `Resume: ${resumes[0].file_name}` : "No Resume Uploaded"}
              </Badge>
              <Badge variant={telegram?.connected ? "emerald" : "slate"}>
                <Send className="h-3 w-3" />
                Telegram: {telegram?.connected ? `@${telegram.telegram_username || "Connected"}` : "Not Connected"}
              </Badge>
              <Badge variant="blue">
                <Clock className="h-3 w-3" />
                Last Run: {formatRelativeDate(preferences?.last_run_at)}
              </Badge>
              {data.schedulerInfo && (
                <>
                  <Badge
                    variant={
                      data.schedulerInfo.status === "Completed" || data.schedulerInfo.status === "Scheduled"
                        ? "emerald"
                        : data.schedulerInfo.status === "Failed"
                          ? "rose"
                          : "amber"
                    }
                  >
                    <Clock className="h-3 w-3" />
                    Daily Schedule: {data.schedulerInfo.status || (data.schedulerInfo.enabled ? "Scheduled" : "Paused")}
                  </Badge>
                  <Badge variant={data.schedulerInfo.enabled ? "blue" : "slate"}>
                    <Clock className="h-3 w-3" />
                    Next Auto-Search:{" "}
                    {data.schedulerInfo.enabled
                      ? `${data.schedulerInfo.time} ${data.schedulerInfo.timezone} (${new Date(
                          data.schedulerInfo.nextScheduledRunAt
                        ).toLocaleString("en-IN", {
                          timeZone: data.schedulerInfo.timezone,
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })})`
                      : "Paused"}
                  </Badge>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button onClick={onRunDiscovery} loading={runningDiscovery}>
              <Play className="h-4 w-4" />
              Run AI Job Discovery Now
            </Button>
            {!telegram?.connected && (
              <Button variant="outline" onClick={() => onNavigate("telegram")}>
                <Send className="h-4 w-4" /> Connect Telegram
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Stat Cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {statCards.map((c) => {
          const Icon = c.icon;
          return (
            <Card key={c.label}>
              <CardContent className="p-5 flex items-start justify-between">
                <div>
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{c.label}</p>
                  <p className="mt-1.5 text-2xl font-bold">{c.value}</p>
                  <p className="mt-1 text-xs text-slate-500">{c.sub}</p>
                </div>
                <div className="h-10 w-10 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
                  <Icon className="h-5 w-5" />
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Recharts 7-day activity */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>7-Day Discovery & Application Activity</CardTitle>
            <CardDescription>Real daily counts from your job matches and application records.</CardDescription>
          </CardHeader>
          <CardContent className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                <XAxis dataKey="day" tick={{ fontSize: 12 }} stroke="#94a3b8" />
                <YAxis allowDecimals={false} tick={{ fontSize: 12 }} stroke="#94a3b8" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#0B1324",
                    borderColor: "#1E293B",
                    borderRadius: "12px",
                    color: "#F8FAFC",
                  }}
                />
                <Bar dataKey="discovered" name="Matched Jobs" fill="#10b981" radius={[6, 6, 0, 0]} />
                <Bar dataKey="applied" name="Submitted Apps" fill="#38bdf8" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        {/* Real AI Agent Activity Timeline */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Bot className="h-4 w-4 text-emerald-500" />
              AI Agent Activity
            </CardTitle>
            <CardDescription>Live task execution history from database logs.</CardDescription>
          </CardHeader>
          <CardContent>
            {tasks.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-xs text-slate-500">
                No agent runs recorded yet. Click <strong>Run AI Job Discovery Now</strong> to execute your first real search.
              </div>
            ) : (
              <div className="space-y-3 max-h-64 overflow-y-auto pr-1">
                {tasks.map((t) => (
                  <div
                    key={t.id}
                    className="flex items-start justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 p-3 text-xs"
                  >
                    <div className="space-y-0.5">
                      <p className="font-semibold capitalize">{t.task_type.replace(/_/g, " ")}</p>
                      <p className="text-slate-500">{formatRelativeDate(t.created_at)}</p>
                      {t.error_message && (
                        <p className="text-rose-500 line-clamp-2">{t.error_message}</p>
                      )}
                    </div>
                    <Badge
                      variant={
                        t.status === "completed"
                          ? "emerald"
                          : t.status === "failed" || t.status === "dead_letter"
                          ? "rose"
                          : "amber"
                      }
                    >
                      {t.status}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Top Recommendations Preview */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Top AI Job Recommendations</CardTitle>
            <CardDescription>Ranked by compatibility score and dream company priority.</CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={() => onNavigate("jobs")}>
            View All Matches
          </Button>
        </CardHeader>
        <CardContent>
          {data.topMatches.length === 0 ? (
            <p className="text-sm text-slate-500 py-4">
              No matched jobs in your workspace yet. Run AI Job Discovery to scan live job feeds.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {data.topMatches.slice(0, 4).map((m) => (
                <div
                  key={m.id}
                  className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 p-4"
                >
                  <div className="min-w-0 pr-3">
                    <div className="flex items-center gap-2">
                      <p className="font-semibold text-sm truncate">{m.job?.title}</p>
                      {m.is_dream_company && (
                        <Badge variant="amber" className="font-bold">
                          <Building2 className="h-3 w-3" /> DREAM COMPANY
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 truncate">
                      {m.job?.company} • {m.job?.location}
                    </p>
                  </div>
                  <Badge variant={m.match_score >= 85 ? "emerald" : "blue"}>
                    {m.match_score}% Match
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
