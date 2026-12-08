"use client";

import React, { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { DashboardShell, type DashboardTab } from "./dashboard-shell";
import { OverviewPanel, type DashboardOverviewData } from "./overview-panel";
import { JobsPanel } from "./jobs-panel";
import { ApplicationsPanel } from "./applications-panel";
import { CareerAgent3DPanel } from "./career-agent-3d-panel";
import { InterviewCoachPanel } from "./interview-coach-panel";
import { TelegramPanel } from "./telegram-panel";
import {
  AccountSettingsPanel,
  AiUsagePanel,
  AutomationSettingsPanel,
  ResumeStudioPanel,
} from "./settings-panels";

interface FullDashboardResponse extends DashboardOverviewData {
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
}

export function DashboardClient() {
  const [activeTab, setActiveTab] = useState<DashboardTab>("overview");
  const [data, setData] = useState<FullDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [runningDiscovery, setRunningDiscovery] = useState(false);

  const loadOverview = useCallback(async () => {
    try {
      const res = await fetch("/api/dashboard/overview");
      if (res.ok) {
        const json = await res.json();
        setData(json);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  async function handleRunDiscovery() {
    setRunningDiscovery(true);
    try {
      const res = await fetch("/api/jobs/discover", { method: "POST" });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error || "Discovery failed");
        return;
      }
      toast.success(
        `Scan complete: ${json.summary.relevantCount} qualifying matches (${json.summary.dreamMatchesCount} dream companies) out of ${json.summary.discoveredCount} unique listings.`
      );
      await loadOverview();
    } finally {
      setRunningDiscovery(false);
    }
  }

  async function handleSavePreferences(patch: Record<string, unknown>) {
    const merged = {
      ...(data?.preferences || {}),
      ...patch,
      complete_onboarding: true,
    };
    const res = await fetch("/api/onboarding", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(merged),
    });
    if (res.ok) {
      toast.success("Preferences updated.");
      await loadOverview();
    } else {
      const d = await res.json();
      toast.error(d.error || "Failed to update preferences.");
    }
  }

  if (loading || !data) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#060B18]">
        <div className="h-9 w-9 animate-spin rounded-full border-2 border-emerald-500 border-t-transparent" />
      </div>
    );
  }

  return (
    <DashboardShell
      activeTab={activeTab}
      onTabChange={setActiveTab}
      userEmail={data.profile?.email || ""}
      userName={data.profile?.full_name || ""}
      isSuperadmin={data.profile?.role === "superadmin"}
      agentActive={Boolean(data.preferences?.agent_active)}
    >
      {activeTab === "overview" && (
        <OverviewPanel
          data={data}
          runningDiscovery={runningDiscovery}
          onRunDiscovery={handleRunDiscovery}
          onNavigate={setActiveTab}
        />
      )}

      {activeTab === "agent" && <CareerAgent3DPanel onNavigateTab={setActiveTab} />}

      {(activeTab === "jobs" || activeTab === "hunter" || activeTab === "dream") && (
        <JobsPanel
          mode={activeTab}
          dreamCompanies={data.preferences?.dream_companies || []}
          priorityCompanies={data.preferences?.priority_companies || []}
          searchOnlyDream={Boolean(data.preferences?.search_only_dream_companies)}
          onSaveDreamSettings={handleSavePreferences}
          onRefreshDashboard={loadOverview}
        />
      )}

      {activeTab === "applications" && (
        <ApplicationsPanel onRefreshDashboard={loadOverview} />
      )}

      {activeTab === "interview" && <InterviewCoachPanel />}

      {activeTab === "resume" && (
        <ResumeStudioPanel resumes={data.resumes} onRefresh={loadOverview} />
      )}

      {activeTab === "telegram" && (
        <TelegramPanel onRefreshDashboard={loadOverview} />
      )}

      {activeTab === "automation" && (
        <AutomationSettingsPanel
          preferences={data.preferences}
          schedulerInfo={data.schedulerInfo}
          scheduledRuns={data.scheduledRuns || []}
          stats={data.stats}
          onSave={handleSavePreferences}
        />
      )}

      {activeTab === "usage" && <AiUsagePanel usage={data.usage || []} />}

      {activeTab === "account" && (
        <AccountSettingsPanel profile={data.profile} onRefresh={loadOverview} />
      )}
    </DashboardShell>
  );
}
