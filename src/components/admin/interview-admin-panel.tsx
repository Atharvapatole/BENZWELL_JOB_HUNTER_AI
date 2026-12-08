"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, BellRing, GraduationCap, RefreshCw, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Switch } from "@/components/ui/primitives";
import type { SuperadminInterviewConfig } from "@/types/database";

interface AdminInterviewStats {
  totalPreparations: number;
  autoPreparations: number;
  totalSessions: number;
  completedSessions: number;
  voiceSessions: number;
  avgPracticeScore: number;
  upcomingInterviews: number;
  pendingReminders: number;
}

interface AdminInterviewResponse {
  config: SuperadminInterviewConfig;
  stats: AdminInterviewStats;
  failedPreparations: Array<{
    id: string;
    user_id: string;
    company_name: string;
    job_title: string;
    error_message: string | null;
    created_at: string;
  }>;
  failedReminders: Array<{
    id: string;
    user_id: string;
    schedule_id: string;
    error_message: string | null;
    scheduled_for_utc: string;
    retry_count: number;
  }>;
}

export function InterviewAdminPanel() {
  const [data, setData] = useState<AdminInterviewResponse | null>(null);
  const [config, setConfig] = useState<SuperadminInterviewConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sweeping, setSweeping] = useState(false);

  async function reload() {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/interview");
      if (res.ok) {
        const json = (await res.json()) as AdminInterviewResponse;
        setData(json);
        setConfig(json.config);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    fetch("/api/admin/interview")
      .then((res) => (res.ok ? res.json() : null))
      .then((json: AdminInterviewResponse | null) => {
        if (!active) return;
        if (json) {
          setData(json);
          setConfig(json.config);
        }
        setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleSave() {
    if (!config) return;
    setSaving(true);
    try {
      const res = await fetch("/api/admin/interview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save_config", ...config }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error || "Could not save Interview Coach settings");
        return;
      }
      setConfig(json.config);
      toast.success("Interview Coach platform configuration saved");
      await reload();
    } finally {
      setSaving(false);
    }
  }

  async function handleSweepReminders() {
    setSweeping(true);
    try {
      const res = await fetch("/api/admin/interview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "process_reminders" }),
      });
      const json = await res.json();
      if (res.ok) {
        toast.success(
          `Processed ${json.reminderSweep?.processed ?? 0} reminder(s): ${json.reminderSweep?.sent ?? 0} sent`
        );
        await reload();
      } else {
        toast.error(json.error || "Reminder sweep failed");
      }
    } finally {
      setSweeping(false);
    }
  }

  if (loading || !data || !config) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="h-7 w-7 animate-spin rounded-full border-2 border-emerald-500 border-t-transparent" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Total Prep Kits</p>
            <p className="text-2xl font-bold mt-1">{data.stats.totalPreparations}</p>
            <p className="text-xs text-emerald-500 mt-1">{data.stats.autoPreparations} auto-generated</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Mock Sessions</p>
            <p className="text-2xl font-bold mt-1">{data.stats.totalSessions}</p>
            <p className="text-xs text-slate-500 mt-1">
              {data.stats.completedSessions} completed · {data.stats.voiceSessions} voice
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Platform Avg Practice Score</p>
            <p className="text-2xl font-bold mt-1 text-emerald-500">{data.stats.avgPracticeScore}/100</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Upcoming Interviews & Reminders</p>
            <p className="text-2xl font-bold mt-1">{data.stats.upcomingInterviews}</p>
            <p className="text-xs text-sky-500 mt-1">{data.stats.pendingReminders} pending reminders</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <GraduationCap className="h-5 w-5 text-emerald-500" />
              Interview Coach Global Controls
            </CardTitle>
            <CardDescription>Enable/disable Interview Coach modules and enforce platform caps</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            {(
              [
                ["enabled", "Enable Interview Coach Module Globally"],
                ["auto_prep_enabled", "Allow Automatic Kit Generation (Discovery & Applications)"],
                ["voice_enabled", "Allow Voice Mock Interview Mode"],
                ["telegram_notifications_enabled", "Allow Interview Coach Telegram Notifications"],
                ["reminders_enabled", "Allow QStash Interview Reminder Delivery"],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className="flex items-center justify-between gap-4">
                <span className="text-xs">{label}</span>
                <Switch
                  checked={Boolean(config[key])}
                  onCheckedChange={(checked) => setConfig({ ...config, [key]: checked })}
                />
              </div>
            ))}

            <div className="grid grid-cols-3 gap-3 pt-2 text-xs">
              <div>
                <label className="text-slate-500">Default Questions</label>
                <Input
                  type="number"
                  min={3}
                  max={35}
                  value={config.default_question_count}
                  onChange={(e) =>
                    setConfig({ ...config, default_question_count: Number(e.target.value) || 10 })
                  }
                />
              </div>
              <div>
                <label className="text-slate-500">Max Questions</label>
                <Input
                  type="number"
                  min={5}
                  max={50}
                  value={config.max_question_count}
                  onChange={(e) =>
                    setConfig({ ...config, max_question_count: Number(e.target.value) || 35 })
                  }
                />
              </div>
              <div>
                <label className="text-slate-500">Max Duration (m)</label>
                <Input
                  type="number"
                  min={10}
                  max={120}
                  value={config.max_session_duration_minutes}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      max_session_duration_minutes: Number(e.target.value) || 60,
                    })
                  }
                />
              </div>
            </div>

            <div className="flex items-center gap-2 pt-2">
              <Button onClick={handleSave} loading={saving}>
                <Save className="h-4 w-4" /> Save Configuration
              </Button>
              <Button variant="secondary" onClick={handleSweepReminders} loading={sweeping}>
                <BellRing className="h-4 w-4" /> Trigger Due Reminders Now
              </Button>
              <Button variant="ghost" onClick={reload}>
                <RefreshCw className="h-4 w-4" />
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-500" />
              Generation & Reminder Error Logs
            </CardTitle>
            <CardDescription>Recent failures reported by preparation kits or reminder deliveries</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs max-h-96 overflow-y-auto">
            {data.failedPreparations.length === 0 && data.failedReminders.length === 0 ? (
              <p className="text-slate-500">No Interview Coach errors recorded.</p>
            ) : (
              <>
                {data.failedPreparations.map((fp) => (
                  <div key={fp.id} className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-3">
                    <div className="flex justify-between">
                      <Badge variant="rose">Prep Failed</Badge>
                      <span className="text-slate-500">{fp.created_at.slice(0, 16)}</span>
                    </div>
                    <p className="font-semibold mt-1">
                      {fp.job_title} — {fp.company_name}
                    </p>
                    <p className="text-rose-500">{fp.error_message || "Unknown error"}</p>
                  </div>
                ))}
                {data.failedReminders.map((fr) => (
                  <div key={fr.id} className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
                    <div className="flex justify-between">
                      <Badge variant="amber">Reminder Failed (Retries: {fr.retry_count})</Badge>
                      <span className="text-slate-500">{fr.scheduled_for_utc.slice(0, 16)}</span>
                    </div>
                    <p className="text-amber-600 dark:text-amber-400 mt-1">
                      {fr.error_message || "Delivery error"}
                    </p>
                  </div>
                ))}
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
