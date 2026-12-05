"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Cpu,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Select, StatusNotice, Switch } from "@/components/ui/primitives";
import { formatRelativeDate } from "@/lib/utils";
import type {
  AiRoutingConfig,
  AiSelectionStrategy,
  AiTaskPreference,
  DiscoveredAiModel,
} from "@/lib/ai/types";
import type { AiProviderName, ProviderHealthRecord } from "@/types/database";

type CatalogueFilter =
  | "all"
  | "free"
  | "text"
  | "vision"
  | "tools"
  | "available"
  | "unavailable";

const STRATEGIES: Array<{ value: AiSelectionStrategy; label: string }> = [
  { value: "reliable_json", label: "Reliable JSON" },
  { value: "strong_text", label: "Strong Text Generation" },
  { value: "creative_writing", label: "Creative Writing" },
  { value: "fast_structured", label: "Fast Structured Output" },
  { value: "deep_reasoning", label: "Deep Reasoning" },
  { value: "instruction_following", label: "Instruction Following" },
];

export function AiProvidersPanel({
  providerHealth,
  providerKeysMasked,
  onReloadOverview,
}: {
  providerHealth: ProviderHealthRecord[];
  providerKeysMasked: Record<string, { configured: boolean; masked: string }>;
  onReloadOverview: () => void;
}) {
  const [models, setModels] = useState<DiscoveredAiModel[]>([]);
  const [taskPrefs, setTaskPrefs] = useState<AiTaskPreference[]>([]);
  const [routingConfig, setRoutingConfig] = useState<AiRoutingConfig>({
    free_mode: true,
    cooldown_minutes: 15,
    auto_refresh_hours: 6,
    max_consecutive_failures: 3,
  });
  const [migrationMissing, setMigrationMissing] = useState(false);

  // Provider configuration edits
  const [keysInput, setKeysInput] = useState<Record<string, string>>({});
  const [defaultModels, setDefaultModels] = useState<Record<string, string>>({});
  const [priorities, setPriorities] = useState<Record<string, number>>({});
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [enabledMap, setEnabledMap] = useState<Record<string, boolean>>({});

  // Busy states
  const [savingProvider, setSavingProvider] = useState<string | null>(null);
  const [testingProvider, setTestingProvider] = useState<string | null>(null);
  const [refreshingTarget, setRefreshingTarget] = useState<string | null>(null);
  const [savingRouting, setSavingRouting] = useState(false);

  // Catalogue filters
  const [filterMode, setFilterMode] = useState<CatalogueFilter>("free");
  const [providerFilter, setProviderFilter] = useState<"all" | AiProviderName>("all");
  const [searchQ, setSearchQ] = useState("");

  useEffect(() => {
    const m: Record<string, string> = {};
    const p: Record<string, number> = {};
    const l: Record<string, number> = {};
    const e: Record<string, boolean> = {};
    for (const ph of providerHealth) {
      m[ph.provider] = ph.default_model;
      p[ph.provider] = ph.priority;
      l[ph.provider] = ph.daily_request_limit;
      e[ph.provider] = ph.enabled;
    }
    queueMicrotask(() => {
      setDefaultModels(m);
      setPriorities(p);
      setLimits(l);
      setEnabledMap(e);
    });
  }, [providerHealth]);

  const loadModelsData = useCallback(async () => {
    const res = await fetch("/api/admin/models");
    if (!res.ok) return;
    const json = await res.json();
    setModels(json.models || []);
    setTaskPrefs(json.taskPreferences || []);
    if (json.routingConfig) setRoutingConfig(json.routingConfig);
    setMigrationMissing(Boolean(json.migrationMissing));
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/admin/models")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!active || !json) return;
        setModels(json.models || []);
        setTaskPrefs(json.taskPreferences || []);
        if (json.routingConfig) setRoutingConfig(json.routingConfig);
        setMigrationMissing(Boolean(json.migrationMissing));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  async function handleSaveProvider(provider: AiProviderName) {
    setSavingProvider(provider);
    try {
      const res = await fetch("/api/admin/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          section: "ai_provider",
          provider,
          enabled: enabledMap[provider] ?? true,
          priority: priorities[provider] ?? 1,
          default_model: defaultModels[provider] ?? "",
          daily_request_limit: limits[provider] ?? 500,
          api_key: keysInput[provider] || "",
        }),
      });
      if (!res.ok) {
        const d = await res.json();
        toast.error(d.error || "Failed to save provider");
        return;
      }
      toast.success(`${provider.toUpperCase()} configuration saved.`);
      setKeysInput((prev) => ({ ...prev, [provider]: "" }));
      onReloadOverview();
      await loadModelsData();
    } finally {
      setSavingProvider(null);
    }
  }

  async function handleTestProvider(provider: AiProviderName) {
    setTestingProvider(provider);
    try {
      const res = await fetch("/api/admin/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target: provider }),
      });
      const data = await res.json();
      if (data.ok) {
        toast.success(`${provider.toUpperCase()}: ${data.details}`);
      } else {
        toast.error(`${provider.toUpperCase()}: ${data.error || "Connection test failed"}`);
      }
      onReloadOverview();
      await loadModelsData();
    } finally {
      setTestingProvider(null);
    }
  }

  async function handleRefreshModels(provider: "all" | AiProviderName) {
    setRefreshingTarget(provider);
    try {
      const res = await fetch("/api/admin/models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "refresh", provider }),
      });
      const data = await res.json();
      if (provider === "all") {
        const results = (data.results || []) as Array<{
          provider: string;
          ok: boolean;
          freeCount: number;
          availableCount: number;
          error?: string;
        }>;
        const okOnes = results.filter((r) => r.ok);
        toast.success(
          `Refreshed ${okOnes.length}/${results.length} providers (${okOnes
            .map((r) => `${r.provider}: ${r.freeCount} free`)
            .join(", ")})`
        );
      } else if (data.success && data.result) {
        toast.success(
          `Discovered ${data.result.availableCount} ${provider} models (${data.result.freeCount} free/eligible).`
        );
      } else {
        toast.error(data.error || `Failed to fetch models for ${provider}`);
      }
      onReloadOverview();
      await loadModelsData();
    } finally {
      setRefreshingTarget(null);
    }
  }

  async function handleSaveRoutingConfig() {
    setSavingRouting(true);
    try {
      const res = await fetch("/api/admin/models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save_routing_config",
          ...routingConfig,
        }),
      });
      if (res.ok) {
        toast.success(
          `Routing settings saved (FREE MODE: ${routingConfig.free_mode ? "ENABLED" : "DISABLED"}).`
        );
      } else {
        toast.error("Failed to save routing configuration.");
      }
    } finally {
      setSavingRouting(false);
    }
  }

  async function handleToggleModel(m: DiscoveredAiModel) {
    const res = await fetch("/api/admin/models", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "toggle_model",
        provider: m.provider,
        model_id: m.model_id,
        enabled: !m.enabled,
      }),
    });
    if (res.ok) {
      toast.success(`${m.model_id} ${!m.enabled ? "enabled" : "disabled"}.`);
      await loadModelsData();
    }
  }

  async function handleResetCooldown(m: DiscoveredAiModel) {
    const res = await fetch("/api/admin/models", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "reset_cooldown",
        provider: m.provider,
        model_id: m.model_id,
      }),
    });
    if (res.ok) {
      toast.success(`${m.model_id} restored to available.`);
      await loadModelsData();
    }
  }

  async function handleSaveTaskPref(pref: AiTaskPreference) {
    const res = await fetch("/api/admin/models", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "save_task_preference", ...pref }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "Failed to save task preference");
      return;
    }
    toast.success(`Updated routing strategy for ${pref.display_name}.`);
    await loadModelsData();
  }

  const filteredModels = useMemo(() => {
    return models.filter((m) => {
      if (providerFilter !== "all" && m.provider !== providerFilter) return false;
      if (filterMode === "free" && m.pricing_type !== "free" && m.pricing_type !== "free_tier") {
        return false;
      }
      if (filterMode === "text" && !m.supports_text) return false;
      if (filterMode === "vision" && !m.supports_vision) return false;
      if (filterMode === "tools" && !m.supports_tools) return false;
      if (filterMode === "available" && m.availability_status !== "available") return false;
      if (filterMode === "unavailable" && m.availability_status === "available") return false;
      if (searchQ.trim()) {
        const hay = `${m.model_name} ${m.model_id} ${m.provider}`.toLowerCase();
        if (!hay.includes(searchQ.toLowerCase())) return false;
      }
      return true;
    });
  }, [models, providerFilter, filterMode, searchQ]);

  const freeEligibleModels = useMemo(
    () =>
      models.filter(
        (m) =>
          m.supports_text &&
          m.enabled &&
          m.availability_status === "available" &&
          (!routingConfig.free_mode || m.pricing_type === "free" || m.pricing_type === "free_tier")
      ),
    [models, routingConfig.free_mode]
  );

  return (
    <div className="space-y-6">
      {migrationMissing && (
        <StatusNotice
          type="warning"
          message="Run supabase/migrations/004_ai_model_discovery.sql in Supabase SQL Editor to persist discovered AI models and task preferences."
        />
      )}

      {/* Global FREE MODE & Fallback Controls */}
      <Card className="border-emerald-500/30 bg-emerald-500/5">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-emerald-500" />
              FREE MODE & Dynamic Fallback Engine
            </CardTitle>
            <CardDescription>
              When FREE MODE is enabled, BENZWELL AI strictly routes only to verified free / free-tier models and never falls back to paid models.
            </CardDescription>
          </div>
          <div className="flex items-center gap-3">
            <Badge variant={routingConfig.free_mode ? "emerald" : "amber"}>
              FREE MODE: {routingConfig.free_mode ? "ENABLED" : "PAID ALLOWED"}
            </Badge>
            <Switch
              checked={routingConfig.free_mode}
              onCheckedChange={(v) => setRoutingConfig({ ...routingConfig, free_mode: v })}
            />
          </div>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-4 items-end text-xs">
          <div className="space-y-1">
            <label>Cooldown (minutes)</label>
            <Input
              type="number"
              min={1}
              value={routingConfig.cooldown_minutes}
              onChange={(e) =>
                setRoutingConfig({ ...routingConfig, cooldown_minutes: Number(e.target.value) })
              }
            />
          </div>
          <div className="space-y-1">
            <label>Auto-Refresh Interval (hours)</label>
            <Input
              type="number"
              min={1}
              value={routingConfig.auto_refresh_hours}
              onChange={(e) =>
                setRoutingConfig({ ...routingConfig, auto_refresh_hours: Number(e.target.value) })
              }
            />
          </div>
          <div className="space-y-1">
            <label>Max Failures Before Cooldown</label>
            <Input
              type="number"
              min={1}
              value={routingConfig.max_consecutive_failures}
              onChange={(e) =>
                setRoutingConfig({
                  ...routingConfig,
                  max_consecutive_failures: Number(e.target.value),
                })
              }
            />
          </div>
          <div className="flex gap-2">
            <Button onClick={handleSaveRoutingConfig} loading={savingRouting} className="flex-1">
              Save Policy
            </Button>
            <Button
              variant="secondary"
              loading={refreshingTarget === "all"}
              onClick={() => handleRefreshModels("all")}
            >
              <RefreshCw className="h-3.5 w-3.5" /> Sync All
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* 3 Provider Cards */}
      <div className="grid gap-5 lg:grid-cols-3">
        {providerHealth.map((ph) => {
          const keyInfo = providerKeysMasked[ph.provider];
          const provModels = models.filter((m) => m.provider === ph.provider);
          const availCount =
            provModels.length > 0
              ? provModels.filter((m) => m.availability_status === "available" && m.supports_text).length
              : ph.available_models_count ?? 0;
          const freeCount =
            provModels.length > 0
              ? provModels.filter(
                  (m) =>
                    (m.pricing_type === "free" || m.pricing_type === "free_tier") &&
                    m.supports_text &&
                    m.availability_status === "available"
                ).length
              : ph.free_models_count ?? 0;
          const failedCount =
            provModels.length > 0
              ? provModels.filter((m) => m.availability_status !== "available").length
              : ph.failed_models_count ?? 0;

          const eligibleForSelect = freeEligibleModels.filter((m) => m.provider === ph.provider);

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
                  Status: <strong>{ph.status}</strong> • Latency: {ph.avg_latency_ms}ms • Last sync:{" "}
                  {formatRelativeDate(ph.last_discovery_at || ph.last_checked_at)}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="grid grid-cols-3 gap-2 rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 text-center">
                  <div>
                    <p className="text-[10px] text-slate-500">Available</p>
                    <p className="font-bold text-sm">{availCount}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-slate-500">Free</p>
                    <p className="font-bold text-sm text-emerald-500">{freeCount}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-slate-500">Failed/Off</p>
                    <p className="font-bold text-sm text-rose-500">{failedCount}</p>
                  </div>
                </div>

                {ph.last_error && (
                  <p className="rounded-lg bg-rose-500/10 p-2 text-[11px] text-rose-500 line-clamp-2">
                    {ph.last_error}
                  </p>
                )}

                <div className="flex items-center justify-between">
                  <span>Provider Enabled</span>
                  <Switch
                    checked={enabledMap[ph.provider] ?? ph.enabled}
                    onCheckedChange={(v) =>
                      setEnabledMap((prev) => ({ ...prev, [ph.provider]: v }))
                    }
                  />
                </div>

                <div className="space-y-1">
                  <label>API Key (leave blank to keep existing)</label>
                  <Input
                    type="password"
                    placeholder="Paste secret key..."
                    value={keysInput[ph.provider] || ""}
                    onChange={(e) =>
                      setKeysInput((prev) => ({ ...prev, [ph.provider]: e.target.value }))
                    }
                  />
                </div>

                <div className="space-y-1">
                  <label>Preferred Model (blank = Auto-Select Best Free)</label>
                  <Select
                    value={defaultModels[ph.provider] ?? ""}
                    onChange={(e) =>
                      setDefaultModels((prev) => ({ ...prev, [ph.provider]: e.target.value }))
                    }
                  >
                    <option value="">Auto-Select Dynamically (Recommended)</option>
                    {eligibleForSelect.map((m) => (
                      <option key={m.model_id} value={m.model_id}>
                        {m.model_id} ({Math.round(m.context_length / 1000)}k)
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label>Priority (1=First)</label>
                    <Input
                      type="number"
                      value={priorities[ph.provider] ?? ph.priority}
                      onChange={(e) =>
                        setPriorities((prev) => ({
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
                      value={limits[ph.provider] ?? ph.daily_request_limit}
                      onChange={(e) =>
                        setLimits((prev) => ({
                          ...prev,
                          [ph.provider]: Number(e.target.value),
                        }))
                      }
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-1">
                  <Button
                    size="sm"
                    loading={savingProvider === ph.provider}
                    onClick={() => handleSaveProvider(ph.provider)}
                  >
                    Save
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={testingProvider === ph.provider}
                    onClick={() => handleTestProvider(ph.provider)}
                  >
                    <Play className="h-3 w-3" /> Test
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    loading={refreshingTarget === ph.provider}
                    onClick={() => handleRefreshModels(ph.provider)}
                  >
                    <RefreshCw className="h-3 w-3" /> Models
                  </Button>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Discovered Model Catalogue */}
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Cpu className="h-5 w-5 text-emerald-500" />
              Live Discovered Model Catalogue ({filteredModels.length} shown / {models.length} total)
            </CardTitle>
            <CardDescription>
              Populated dynamically from OpenRouter, Groq, and Google Gemini APIs. No static 25-model cap.
            </CardDescription>
          </div>
          <Button
            size="sm"
            variant="outline"
            loading={refreshingTarget === "all"}
            onClick={() => handleRefreshModels("all")}
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh Catalogue
          </Button>
        </CardHeader>

        <CardContent className="space-y-4">
          {/* Filters */}
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ["all", "All Models"],
                ["free", "Free Models"],
                ["text", "Text Models"],
                ["vision", "Vision Models"],
                ["tools", "Tool Calling"],
                ["available", "Available"],
                ["unavailable", "Unavailable"],
              ] as Array<[CatalogueFilter, string]>
            ).map(([key, label]) => (
              <Button
                key={key}
                size="sm"
                variant={filterMode === key ? "primary" : "outline"}
                onClick={() => setFilterMode(key)}
              >
                {label}
              </Button>
            ))}

            <Select
              className="w-36 ml-auto"
              value={providerFilter}
              onChange={(e) => setProviderFilter(e.target.value as "all" | AiProviderName)}
            >
              <option value="all">All Providers</option>
              <option value="openrouter">OpenRouter</option>
              <option value="groq">Groq</option>
              <option value="gemini">Gemini</option>
            </Select>

            <Input
              className="w-56"
              placeholder="Search model name or ID..."
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
            />
          </div>

          <div className="overflow-x-auto max-h-[460px] overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-100 dark:bg-[#0B1324] border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="p-3">Model Name & ID</th>
                  <th className="p-3">Provider</th>
                  <th className="p-3">Pricing</th>
                  <th className="p-3">Context</th>
                  <th className="p-3">Capabilities</th>
                  <th className="p-3">Status & Health</th>
                  <th className="p-3">Last Checked</th>
                  <th className="p-3 text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {filteredModels.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-8 text-center text-slate-500">
                      No models match this filter. Click <strong>Models</strong> on any provider card or{" "}
                      <strong>Refresh Catalogue</strong> to fetch live models.
                    </td>
                  </tr>
                ) : (
                  filteredModels.slice(0, 150).map((m) => (
                    <tr key={`${m.provider}:${m.model_id}`} className="hover:bg-slate-50/60 dark:hover:bg-slate-900/30">
                      <td className="p-3 max-w-xs">
                        <p className="font-semibold truncate">{m.model_name}</p>
                        <p className="font-mono text-[11px] text-slate-500 truncate">{m.model_id}</p>
                      </td>
                      <td className="p-3 uppercase font-semibold">{m.provider}</td>
                      <td className="p-3">
                        <Badge
                          variant={
                            m.pricing_type === "free" || m.pricing_type === "free_tier"
                              ? "emerald"
                              : m.pricing_type === "dynamic"
                              ? "amber"
                              : "rose"
                          }
                        >
                          {m.pricing_type === "free"
                            ? "Free ($0)"
                            : m.pricing_type === "free_tier"
                            ? "Free Tier"
                            : m.pricing_type}
                        </Badge>
                      </td>
                      <td className="p-3 font-mono">
                        {m.context_length ? `${Math.round(m.context_length / 1000)}k` : "—"}
                      </td>
                      <td className="p-3">
                        <div className="flex flex-wrap gap-1">
                          {m.supports_text && <Badge variant="slate">Text</Badge>}
                          {m.supports_json && <Badge variant="blue">JSON</Badge>}
                          {m.supports_tools && <Badge variant="emerald">Tools</Badge>}
                          {m.supports_vision && <Badge variant="amber">Vision</Badge>}
                        </div>
                      </td>
                      <td className="p-3">
                        <Badge
                          variant={
                            m.availability_status === "available"
                              ? "emerald"
                              : m.availability_status === "rate_limited" ||
                                m.availability_status === "cooldown"
                              ? "amber"
                              : "rose"
                          }
                        >
                          {m.availability_status}
                        </Badge>
                        <p className="text-[10px] text-slate-500 mt-0.5">
                          ✓ {m.success_count} / ✕ {m.failure_count} • {m.avg_latency_ms}ms
                        </p>
                        {m.last_error && (
                          <p className="text-[10px] text-rose-500 max-w-[180px] truncate" title={m.last_error}>
                            {m.last_error}
                          </p>
                        )}
                      </td>
                      <td className="p-3 text-slate-500">
                        {formatRelativeDate(m.last_checked_at)}
                      </td>
                      <td className="p-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          {m.availability_status !== "available" && (
                            <Button
                              size="sm"
                              variant="outline"
                              title="Restore model"
                              onClick={() => handleResetCooldown(m)}
                            >
                              <RotateCcw className="h-3 w-3" />
                            </Button>
                          )}
                          <Switch
                            checked={m.enabled}
                            onCheckedChange={() => handleToggleModel(m)}
                          />
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Task-Based Model Routing Preferences */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-emerald-500" />
            Task-Based Model Routing Preferences
          </CardTitle>
          <CardDescription>
            Customize selection strategy or preferred free model per AI workflow. Unavailable models fall back automatically.
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="p-3">AI Task</th>
                <th className="p-3">Selection Strategy</th>
                <th className="p-3">Preferred Provider</th>
                <th className="p-3">Preferred Model</th>
                <th className="p-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {taskPrefs.map((tp) => {
                const candidateModels = freeEligibleModels.filter(
                  (m) => !tp.preferred_provider || m.provider === tp.preferred_provider
                );
                return (
                  <tr key={tp.task_key}>
                    <td className="p-3 font-semibold">{tp.display_name}</td>
                    <td className="p-3">
                      <Select
                        value={tp.selection_strategy}
                        onChange={(e) =>
                          setTaskPrefs((prev) =>
                            prev.map((x) =>
                              x.task_key === tp.task_key
                                ? { ...x, selection_strategy: e.target.value as AiSelectionStrategy }
                                : x
                            )
                          )
                        }
                      >
                        {STRATEGIES.map((s) => (
                          <option key={s.value} value={s.value}>
                            {s.label}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td className="p-3">
                      <Select
                        value={tp.preferred_provider || ""}
                        onChange={(e) =>
                          setTaskPrefs((prev) =>
                            prev.map((x) =>
                              x.task_key === tp.task_key
                                ? {
                                    ...x,
                                    preferred_provider: (e.target.value || null) as AiProviderName | null,
                                  }
                                : x
                            )
                          )
                        }
                      >
                        <option value="">Auto (By Priority)</option>
                        <option value="openrouter">OpenRouter</option>
                        <option value="groq">Groq</option>
                        <option value="gemini">Gemini</option>
                      </Select>
                    </td>
                    <td className="p-3">
                      <Select
                        value={tp.preferred_model_id || ""}
                        onChange={(e) =>
                          setTaskPrefs((prev) =>
                            prev.map((x) =>
                              x.task_key === tp.task_key
                                ? { ...x, preferred_model_id: e.target.value || null }
                                : x
                            )
                          )
                        }
                      >
                        <option value="">Auto-Select Best Eligible</option>
                        {candidateModels.map((m) => (
                          <option key={`${m.provider}:${m.model_id}`} value={m.model_id}>
                            [{m.provider}] {m.model_id}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td className="p-3 text-right">
                      <Button size="sm" variant="secondary" onClick={() => handleSaveTaskPref(tp)}>
                        <CheckCircle2 className="h-3.5 w-3.5" /> Save
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
