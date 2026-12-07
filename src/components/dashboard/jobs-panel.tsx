"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ExternalLink,
  Filter,
  Link as LinkIcon,
  Loader2,
  MapPin,
  Play,
  Plus,
  Search,
  Sparkles,
  Star,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Select } from "@/components/ui/primitives";
import { formatRelativeDate } from "@/lib/utils";
import type { JobDiscoveryTaskRecord, JobMatchRecord } from "@/types/database";

interface EnrichedMatch extends JobMatchRecord {
  application?: { id: string; application_status: string } | null;
}

interface ReadinessStatus {
  ready: boolean;
  code: string | null;
  message: string | null;
}

function getTierDisplay(score: number, eligible?: boolean): {
  label: string;
  variant: "emerald" | "blue" | "slate" | "rose";
} {
  if (eligible === false) return { label: "Filtered Out", variant: "rose" };
  if (score >= 80) return { label: "Excellent Match", variant: "emerald" };
  if (score >= 65) return { label: "Good Match", variant: "blue" };
  if (score >= 50) return { label: "Possible Match", variant: "slate" };
  return { label: "Low Score", variant: "rose" };
}

export function JobsPanel({
  mode,
  dreamCompanies,
  priorityCompanies,
  searchOnlyDream,
  onSaveDreamSettings,
  onRefreshDashboard,
}: {
  mode: "jobs" | "hunter" | "dream";
  dreamCompanies: string[];
  priorityCompanies: string[];
  searchOnlyDream: boolean;
  onSaveDreamSettings: (next: {
    dream_companies: string[];
    priority_companies: string[];
    search_only_dream_companies: boolean;
  }) => Promise<void>;
  onRefreshDashboard: () => void;
}) {
  const [matches, setMatches] = useState<EnrichedMatch[]>([]);
  const [readiness, setReadiness] = useState<ReadinessStatus>({
    ready: true,
    code: null,
    message: null,
  });
  const [currentTask, setCurrentTask] = useState<JobDiscoveryTaskRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [discovering, setDiscovering] = useState(false);
  const [preparingJobId, setPreparingJobId] = useState<string | null>(null);

  // Filters
  const [searchQ, setSearchQ] = useState("");
  const [minScore, setMinScore] = useState("50");
  const [includeLow, setIncludeLow] = useState(false);
  const [dreamOnly, setDreamOnly] = useState(false);
  const [remoteOnly, setRemoteOnly] = useState(false);
  const [sort, setSort] = useState("score");

  // Import custom job URL
  const [importUrl, setImportUrl] = useState("");
  const [importing, setImporting] = useState(false);

  // Dream company editor
  const [newCompany, setNewCompany] = useState("");
  const [localDream, setLocalDream] = useState(dreamCompanies);
  const [localPriority, setLocalPriority] = useState(priorityCompanies);

  // Selected match details
  const [selectedMatch, setSelectedMatch] = useState<EnrichedMatch | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    queueMicrotask(() => {
      setLocalDream(dreamCompanies);
      setLocalPriority(priorityCompanies);
    });
  }, [dreamCompanies, priorityCompanies, searchOnlyDream]);

  useEffect(() => {
    queueMicrotask(() => {
      setDreamOnly(false);
    });
  }, [mode]);

  const loadMatches = useCallback(async () => {
    try {
      const effectiveMin = includeLow ? "0" : minScore;
      const qs = new URLSearchParams({
        minScore: effectiveMin,
        includeLow: String(includeLow),
        dreamOnly: String(dreamOnly),
        remoteOnly: String(remoteOnly),
        q: searchQ,
        sort,
      });
      const res = await fetch(`/api/jobs/discover?${qs.toString()}`, { cache: "no-store" });
      const data = await res.json();
      if (res.ok) {
        setMatches(data.matches || []);
        if (data.readiness) setReadiness(data.readiness);
        if (data.currentTask) setCurrentTask(data.currentTask);
      }
    } finally {
      setLoading(false);
    }
  }, [minScore, includeLow, dreamOnly, remoteOnly, searchQ, sort]);

  useEffect(() => {
    void loadMatches();
  }, [loadMatches]);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
    };
  }, []);

  async function handleRunDiscovery() {
    if (!readiness.ready) {
      toast.error(readiness.message || "Upload your resume and set preferences before scanning.");
      return;
    }

    setDiscovering(true);
    setCurrentTask((prev) =>
      prev
        ? {
            ...prev,
            status: "processing",
            progress_step: "loading_profile",
            progress_message: "Loading user profile and uploaded resume...",
            progress_percent: 10,
          }
        : null
    );

    if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
    pollTimerRef.current = window.setInterval(() => {
      void fetch("/api/jobs/discover", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.currentTask) setCurrentTask(d.currentTask);
        })
        .catch(() => undefined);
    }, 1200);

    try {
      const res = await fetch("/api/jobs/discover", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Discovery failed");
        await loadMatches();
        return;
      }
      const s = data.summary;
      toast.success(
        `Scan complete: ${s.relevantCount} qualifying matches (${s.excellentCount} excellent, ${s.dreamMatchesCount} dream companies) out of ${s.discoveredCount} unique openings.`
      );
      await loadMatches();
      onRefreshDashboard();
    } finally {
      if (pollTimerRef.current) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      setDiscovering(false);
    }
  }

  async function handlePrepareApplication(jobId: string) {
    setPreparingJobId(jobId);
    try {
      const res = await fetch("/api/applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to prepare application");
        return;
      }
      toast.success(
        data.created
          ? "Tailored resume PDF, cover letter, and answers prepared!"
          : "Application already prepared—check My Applications."
      );
      await loadMatches();
      onRefreshDashboard();
    } finally {
      setPreparingJobId(null);
    }
  }

  async function handleImportUrl(e: React.FormEvent) {
    e.preventDefault();
    if (!importUrl.trim()) return;
    setImporting(true);
    try {
      const res = await fetch("/api/jobs/import-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: importUrl.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to import URL");
        return;
      }
      toast.success(`Imported "${data.job.title}" (${data.match.match_score}% match)!`);
      setImportUrl("");
      await loadMatches();
    } finally {
      setImporting(false);
    }
  }

  const sourceErrors = (currentTask?.source_summary?.sourceErrors as Record<string, string> | undefined) || {};
  const sourceErrorList = Object.entries(sourceErrors);

  return (
    <div className="space-y-6">
      {!readiness.ready && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 flex items-start gap-3 text-sm text-amber-800 dark:text-amber-300">
          <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold">Complete Resume & Profile Setup Required</p>
            <p className="text-xs leading-relaxed">
              {readiness.message ||
                "Please upload and parse your resume and set target job preferences before scanning."}
            </p>
          </div>
        </div>
      )}

      {mode === "dream" && (
        <Card>
          <CardHeader>
            <CardTitle>Dream Companies Configuration</CardTitle>
            <CardDescription>
              Prioritize roles at companies you dream of joining without restricting suitable jobs from other companies.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex gap-2">
              <Input
                placeholder="Add dream company (e.g. Google, Microsoft, Stripe)"
                value={newCompany}
                onChange={(e) => setNewCompany(e.target.value)}
              />
              <Button
                type="button"
                onClick={async () => {
                  if (!newCompany.trim()) return;
                  const next = Array.from(new Set([...localDream, newCompany.trim()]));
                  setLocalDream(next);
                  setNewCompany("");
                  await onSaveDreamSettings({
                    dream_companies: next,
                    priority_companies: localPriority,
                    search_only_dream_companies: false,
                  });
                }}
              >
                <Plus className="h-4 w-4" /> Add
              </Button>
            </div>

            <div className="flex flex-wrap gap-2">
              {localDream.map((c) => {
                const starred = localPriority.includes(c);
                return (
                  <div
                    key={c}
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs"
                  >
                    <button
                      type="button"
                      onClick={async () => {
                        const nextP = starred
                          ? localPriority.filter((x) => x !== c)
                          : [...localPriority, c];
                        setLocalPriority(nextP);
                        await onSaveDreamSettings({
                          dream_companies: localDream,
                          priority_companies: nextP,
                          search_only_dream_companies: false,
                        });
                      }}
                    >
                      <Star className={`h-3.5 w-3.5 ${starred ? "fill-amber-400 text-amber-400" : "text-slate-400"}`} />
                    </button>
                    <span className="font-semibold">{c}</span>
                    <button
                      type="button"
                      onClick={async () => {
                        const nextD = localDream.filter((x) => x !== c);
                        const nextP = localPriority.filter((x) => x !== c);
                        setLocalDream(nextD);
                        setLocalPriority(nextP);
                        await onSaveDreamSettings({
                          dream_companies: nextD,
                          priority_companies: nextP,
                          search_only_dream_companies: false,
                        });
                      }}
                    >
                      <X className="h-3.5 w-3.5 text-slate-400 hover:text-rose-500" />
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5 text-xs text-slate-600 dark:text-slate-300">
              <p className="font-semibold text-emerald-500">All-Company Discovery Active</p>
              <p className="mt-0.5">
                Dream Companies are prioritized and badged as <strong>DREAM COMPANY</strong> when they genuinely match your resume.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Action Bar: Live Scan + URL Import */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardContent className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="font-semibold text-sm">Personalized AI Job Discovery Engine</p>
              <p className="text-xs text-slate-500">
                Matches live openings against your resume, role titles, experience & locations.
              </p>
            </div>
            <Button
              onClick={handleRunDiscovery}
              loading={discovering}
              disabled={!readiness.ready}
            >
              <Play className="h-4 w-4" /> Scan Jobs Now
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5">
            <form onSubmit={handleImportUrl} className="flex gap-2">
              <div className="relative flex-1">
                <LinkIcon className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <Input
                  type="url"
                  placeholder="Paste any public job URL to import & score..."
                  className="pl-9"
                  value={importUrl}
                  onChange={(e) => setImportUrl(e.target.value)}
                />
              </div>
              <Button type="submit" variant="secondary" loading={importing}>
                Import
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>

      {/* Real Task Progress Banner */}
      {(discovering || currentTask) && (
        <Card className="border-emerald-500/20">
          <CardContent className="p-4 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-medium">
                {discovering || currentTask?.status === "processing" ? (
                  <Loader2 className="h-4 w-4 animate-spin text-emerald-500" />
                ) : currentTask?.status === "failed" ? (
                  <AlertTriangle className="h-4 w-4 text-rose-500" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                )}
                <span>
                  {discovering
                    ? currentTask?.progress_message || "Running personalized discovery..."
                    : currentTask?.progress_message || "Latest scan completed"}
                </span>
              </div>
              <div className="flex items-center gap-2 text-slate-500">
                {currentTask?.completed_at && !discovering && (
                  <span>
                    {currentTask.relevant_count} relevant / {currentTask.discovered_count} scanned •{" "}
                    {formatRelativeDate(currentTask.completed_at)}
                  </span>
                )}
                <Badge
                  variant={
                    currentTask?.status === "completed"
                      ? "emerald"
                      : currentTask?.status === "failed"
                        ? "rose"
                        : "amber"
                  }
                >
                  {discovering ? `${currentTask?.progress_percent ?? 25}%` : currentTask?.status || "ready"}
                </Badge>
              </div>
            </div>

            {discovering && (
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                <div
                  className="h-full bg-emerald-500 transition-all duration-300"
                  style={{ width: `${Math.max(10, currentTask?.progress_percent ?? 15)}%` }}
                />
              </div>
            )}

            {sourceErrorList.length > 0 && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400">
                Partial source warnings: {sourceErrorList.map(([s, e]) => `${s} (${e})`).join(" • ")}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Filters */}
      <Card>
        <CardContent className="p-4 flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              placeholder="Filter by title, company, or location..."
              className="pl-9"
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") loadMatches();
              }}
            />
          </div>
          <Select className="w-44" value={minScore} onChange={(e) => setMinScore(e.target.value)}>
            <option value="50">Qualifying (50%+)</option>
            <option value="65">Good Match (65%+)</option>
            <option value="80">Excellent (80%+)</option>
          </Select>
          <Select className="w-40" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="score">Best Match</option>
            <option value="recent">Recently Discovered</option>
            <option value="salary">Highest Salary</option>
          </Select>
          <Button
            type="button"
            variant={dreamOnly ? "primary" : "outline"}
            size="sm"
            onClick={() => setDreamOnly(!dreamOnly)}
          >
            <Building2 className="h-3.5 w-3.5" /> Dream Only
          </Button>
          <Button
            type="button"
            variant={remoteOnly ? "primary" : "outline"}
            size="sm"
            onClick={() => setRemoteOnly(!remoteOnly)}
          >
            Remote
          </Button>
          <Button
            type="button"
            variant={includeLow ? "primary" : "outline"}
            size="sm"
            onClick={() => setIncludeLow(!includeLow)}
          >
            <Filter className="h-3.5 w-3.5" /> Show &lt;50% / Filtered
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={loadMatches}>
            Apply
          </Button>
        </CardContent>
      </Card>

      {/* Results */}
      {loading ? (
        <div className="py-12 text-center text-sm text-slate-500">Loading matched jobs...</div>
      ) : matches.length === 0 ? (
        <Card>
          <CardContent className="p-10 text-center space-y-3">
            <Sparkles className="mx-auto h-8 w-8 text-emerald-500" />
            <p className="font-semibold">No qualifying matches found for the current filters</p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Irrelevant roles under 50% compatibility are automatically hidden from your main feed.
              Click <strong>Scan Jobs Now</strong> to search live feeds using your resume, or toggle{" "}
              <strong>Show &lt;50% / Filtered</strong> to inspect excluded listings.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {matches.map((m) => {
            const job = m.job!;
            const tier = getTierDisplay(m.match_score, m.eligible);
            const details = m.explanation_details;
            const reasonsList = details?.reasons?.length
              ? details.reasons
              : [m.match_explanation];
            const gapsList = details?.missing_qualifications?.length
              ? details.missing_qualifications
              : (m.missing_skills || []).slice(0, 2).map((s) => `Mentions ${s}`);

            return (
              <Card key={m.id} className="flex flex-col justify-between hover:border-emerald-500/40 transition">
                <CardContent className="p-5 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="font-bold text-base truncate">{job.title}</h3>
                      <p className="text-sm font-medium text-emerald-500">{job.company}</p>
                    </div>
                    <div className="text-right shrink-0 space-y-1">
                      <Badge variant={tier.variant}>
                        {m.match_score}/100 • {tier.label}
                      </Badge>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2 text-xs text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5" /> {job.location}
                    </span>
                    {job.salary && <span>• {job.salary}</span>}
                    <span>• {job.job_type}</span>
                    {job.experience && <span>• {job.experience}</span>}
                    <span>• {formatRelativeDate(job.posted_at || job.discovered_at)}</span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {m.is_dream_company && (
                      <Badge variant="amber" className="font-bold tracking-wide">
                        ★ DREAM COMPANY
                      </Badge>
                    )}
                    <Badge variant="slate">{job.source}</Badge>
                    {m.application && (
                      <Badge variant="emerald">{m.application.application_status}</Badge>
                    )}
                  </div>

                  {/* Why This Job Matches You */}
                  <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3 space-y-1.5 text-xs">
                    <p className="font-semibold text-slate-800 dark:text-slate-100">
                      Why This Job Matches You
                    </p>
                    <ul className="space-y-0.5 text-slate-600 dark:text-slate-300 list-disc pl-4">
                      {reasonsList.slice(0, 3).map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                    {m.rejection_reason && (
                      <p className="text-rose-500 font-medium">Excluded: {m.rejection_reason}</p>
                    )}
                    {!m.rejection_reason && gapsList.length > 0 && (
                      <p className="text-amber-600 dark:text-amber-400">
                        Missing / Gap: {gapsList[0]}
                      </p>
                    )}
                  </div>

                  {m.matched_skills?.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {m.matched_skills.slice(0, 6).map((s) => (
                        <span
                          key={s}
                          className="rounded-md bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-600 dark:text-emerald-300"
                        >
                          {s}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <Button
                      size="sm"
                      disabled={Boolean(m.application)}
                      loading={preparingJobId === job.id}
                      onClick={() => handlePrepareApplication(job.id)}
                    >
                      {m.application ? m.application.application_status : "Prepare Application"}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setSelectedMatch(m)}
                    >
                      Match Breakdown
                    </Button>
                    <a href={job.application_url} target="_blank" rel="noreferrer" className="ml-auto">
                      <Button size="sm" variant="ghost">
                        Listing <ExternalLink className="h-3.5 w-3.5" />
                      </Button>
                    </a>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Match Breakdown Modal */}
      {selectedMatch && selectedMatch.job && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <Card className="w-full max-w-2xl max-h-[88vh] overflow-y-auto">
            <CardHeader className="flex flex-row items-start justify-between">
              <div>
                <CardTitle>{selectedMatch.job.title}</CardTitle>
                <CardDescription>
                  {selectedMatch.job.company} • {selectedMatch.job.location} •{" "}
                  {selectedMatch.match_score}/100 ({getTierDisplay(selectedMatch.match_score, selectedMatch.eligible).label})
                </CardDescription>
              </div>
              <button type="button" onClick={() => setSelectedMatch(null)}>
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                {[
                  ["Skills (30%)", selectedMatch.skills_score],
                  ["Title (20%)", selectedMatch.title_score ?? selectedMatch.skills_score],
                  ["Experience (15%)", selectedMatch.experience_score],
                  ["Description (15%)", selectedMatch.description_score ?? selectedMatch.skills_score],
                  ["Location (10%)", selectedMatch.location_score],
                  ["Education (5%)", selectedMatch.education_score],
                  ["Salary/Type (5%)", selectedMatch.salary_score],
                ].map(([label, score]) => (
                  <div key={String(label)} className="rounded-xl border border-slate-200 dark:border-slate-800 p-2.5">
                    <p className="text-[11px] text-slate-500">{label}</p>
                    <p className="text-base font-bold text-emerald-500">{score}%</p>
                  </div>
                ))}
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-[#070D1B] p-3.5 text-xs space-y-1.5">
                <p className="font-semibold">Why This Job Matches You:</p>
                {selectedMatch.explanation_details?.reasons?.length ? (
                  <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-300">
                    {selectedMatch.explanation_details.reasons.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-slate-600 dark:text-slate-300">{selectedMatch.match_explanation}</p>
                )}
              </div>
              {(selectedMatch.explanation_details?.missing_qualifications?.length ||
                selectedMatch.missing_skills.length > 0) && (
                <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-xs space-y-1">
                  <p className="font-semibold text-amber-600 dark:text-amber-400">
                    Missing / Preferred Qualifications & Skill Gaps:
                  </p>
                  <ul className="list-disc pl-4 space-y-0.5 text-slate-600 dark:text-slate-300">
                    {(selectedMatch.explanation_details?.missing_qualifications?.length
                      ? selectedMatch.explanation_details.missing_qualifications
                      : selectedMatch.missing_skills
                    ).map((gap, i) => (
                      <li key={i}>{gap}</li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap max-h-56 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                {selectedMatch.job.description || "No extended description available."}
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
