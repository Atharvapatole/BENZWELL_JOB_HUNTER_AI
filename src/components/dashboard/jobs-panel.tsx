"use client";

import React, { useEffect, useState } from "react";
import {
  Building2,
  ExternalLink,
  Link as LinkIcon,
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
import { Badge, Input, Select, Switch } from "@/components/ui/primitives";
import { formatRelativeDate } from "@/lib/utils";
import type { JobMatchRecord } from "@/types/database";

interface EnrichedMatch extends JobMatchRecord {
  application?: { id: string; application_status: string } | null;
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
  const [loading, setLoading] = useState(true);
  const [discovering, setDiscovering] = useState(false);
  const [preparingJobId, setPreparingJobId] = useState<string | null>(null);

  // Filters
  const [searchQ, setSearchQ] = useState("");
  const [minScore, setMinScore] = useState("0");
  const [dreamOnly, setDreamOnly] = useState(mode === "dream");
  const [remoteOnly, setRemoteOnly] = useState(false);
  const [sort, setSort] = useState("score");

  // Import custom job URL
  const [importUrl, setImportUrl] = useState("");
  const [importing, setImporting] = useState(false);

  // Dream company editor
  const [newCompany, setNewCompany] = useState("");
  const [localDream, setLocalDream] = useState(dreamCompanies);
  const [localPriority, setLocalPriority] = useState(priorityCompanies);
  const [localOnlyDream, setLocalOnlyDream] = useState(searchOnlyDream);

  // Selected match details
  const [selectedMatch, setSelectedMatch] = useState<EnrichedMatch | null>(null);

  useEffect(() => {
    queueMicrotask(() => {
      setLocalDream(dreamCompanies);
      setLocalPriority(priorityCompanies);
      setLocalOnlyDream(searchOnlyDream);
    });
  }, [dreamCompanies, priorityCompanies, searchOnlyDream]);

  async function loadMatches() {
    try {
      const qs = new URLSearchParams({
        minScore,
        dreamOnly: String(dreamOnly),
        remoteOnly: String(remoteOnly),
        q: searchQ,
        sort,
      });
      const res = await fetch(`/api/jobs/discover?${qs.toString()}`);
      const data = await res.json();
      if (res.ok) setMatches(data.matches || []);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadMatches();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minScore, dreamOnly, remoteOnly, sort]);

  async function handleRunDiscovery() {
    setDiscovering(true);
    try {
      const res = await fetch("/api/jobs/discover", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Discovery failed");
        return;
      }
      toast.success(
        `Discovered ${data.summary.discoveredCount} live jobs (${data.summary.dreamMatchesCount} dream matches).`
      );
      await loadMatches();
      onRefreshDashboard();
    } finally {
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

  return (
    <div className="space-y-6">
      {mode === "dream" && (
        <Card>
          <CardHeader>
            <CardTitle>Dream Companies Configuration</CardTitle>
            <CardDescription>
              Prioritize roles at companies you dream of joining. Starred companies receive top matching priority.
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
                    search_only_dream_companies: localOnlyDream,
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
                          search_only_dream_companies: localOnlyDream,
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
                          search_only_dream_companies: localOnlyDream,
                        });
                      }}
                    >
                      <X className="h-3.5 w-3.5 text-slate-400 hover:text-rose-500" />
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
              <div>
                <p className="text-sm font-medium">Search Only Dream Companies</p>
                <p className="text-xs text-slate-500">Restrict automated discovery exclusively to companies above.</p>
              </div>
              <Switch
                checked={localOnlyDream}
                onCheckedChange={async (v) => {
                  setLocalOnlyDream(v);
                  await onSaveDreamSettings({
                    dream_companies: localDream,
                    priority_companies: localPriority,
                    search_only_dream_companies: v,
                  });
                }}
              />
            </div>
          </CardContent>
        </Card>
      )}

      {/* Action Bar: Live Scan + URL Import */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardContent className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="font-semibold text-sm">Live AI Job Discovery Engine</p>
              <p className="text-xs text-slate-500">
                Scans Remotive, Arbeitnow, The Muse, Greenhouse, Lever & configured APIs.
              </p>
            </div>
            <Button onClick={handleRunDiscovery} loading={discovering}>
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
          <Select className="w-36" value={minScore} onChange={(e) => setMinScore(e.target.value)}>
            <option value="0">All Scores</option>
            <option value="70">70%+ Match</option>
            <option value="80">80%+ Match</option>
            <option value="90">90%+ Match</option>
          </Select>
          <Select className="w-36" value={sort} onChange={(e) => setSort(e.target.value)}>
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
            <p className="font-semibold">No matching jobs found for the current filters</p>
            <p className="text-xs text-slate-500">
              Click <strong>Scan Jobs Now</strong> to query live job feeds using your resume and preferences.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {matches.map((m) => {
            const job = m.job!;
            return (
              <Card key={m.id} className="flex flex-col justify-between hover:border-emerald-500/40 transition">
                <CardContent className="p-5 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="font-bold text-base truncate">{job.title}</h3>
                      <p className="text-sm font-medium text-emerald-500">{job.company}</p>
                    </div>
                    <Badge variant={m.match_score >= 85 ? "emerald" : m.match_score >= 70 ? "blue" : "slate"}>
                      {m.match_score}% Match
                    </Badge>
                  </div>

                  <div className="flex flex-wrap gap-2 text-xs text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5" /> {job.location}
                    </span>
                    {job.salary && <span>• {job.salary}</span>}
                    <span>• {job.job_type}</span>
                    <span>• {formatRelativeDate(job.posted_at || job.discovered_at)}</span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {m.is_dream_company && <Badge variant="amber">Dream Company</Badge>}
                    <Badge variant="slate">{job.source}</Badge>
                    {m.application && (
                      <Badge variant="emerald">{m.application.application_status}</Badge>
                    )}
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                    {m.match_explanation}
                  </p>

                  {m.matched_skills?.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {m.matched_skills.slice(0, 5).map((s) => (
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
                  {selectedMatch.job.company} • {selectedMatch.job.location} • {selectedMatch.match_score}% Overall Match
                </CardDescription>
              </div>
              <button type="button" onClick={() => setSelectedMatch(null)}>
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
                {[
                  ["Skills", selectedMatch.skills_score],
                  ["Experience", selectedMatch.experience_score],
                  ["Location", selectedMatch.location_score],
                  ["Education", selectedMatch.education_score],
                  ["Salary", selectedMatch.salary_score],
                ].map(([label, score]) => (
                  <div key={String(label)} className="rounded-xl border border-slate-200 dark:border-slate-800 p-2.5">
                    <p className="text-[11px] text-slate-500">{label}</p>
                    <p className="text-base font-bold text-emerald-500">{score}%</p>
                  </div>
                ))}
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-[#070D1B] p-3.5 text-xs">
                <p className="font-semibold mb-1">Why this job matches:</p>
                <p className="text-slate-600 dark:text-slate-300">{selectedMatch.match_explanation}</p>
              </div>
              {selectedMatch.missing_skills.length > 0 && (
                <div className="text-xs">
                  <p className="font-semibold mb-1 text-amber-500">Skills Gap / To Highlight:</p>
                  <p className="text-slate-500">{selectedMatch.missing_skills.join(", ")}</p>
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
