"use client";

import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  ExternalLink,
  FileDown,
  Kanban,
  Table as TableIcon,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Select, Textarea } from "@/components/ui/primitives";
import { formatRelativeDate } from "@/lib/utils";
import { APPLICATION_STATUSES, type ApplicationRecord, type ApplicationStatus } from "@/types/database";

interface EnrichedApplication extends ApplicationRecord {
  resumeSignedUrl?: string | null;
}

const KANBAN_COLUMNS: ApplicationStatus[] = [
  "Awaiting Approval",
  "Ready to Apply",
  "Manual Action Required",
  "Applied",
  "Interview",
  "Offer Received",
];

export function ApplicationsPanel({ onRefreshDashboard }: { onRefreshDashboard: () => void }) {
  const [applications, setApplications] = useState<EnrichedApplication[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<"table" | "kanban">("table");
  const [statusFilter, setStatusFilter] = useState("");
  const [searchQ, setSearchQ] = useState("");
  const [activeApp, setActiveApp] = useState<EnrichedApplication | null>(null);
  const [coverLetterEdit, setCoverLetterEdit] = useState("");
  const [confirmationRef, setConfirmationRef] = useState("");
  const [saving, setSaving] = useState(false);

  async function loadApps() {
    try {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : "";
      const res = await fetch(`/api/applications${qs}`);
      const data = await res.json();
      if (res.ok) setApplications(data.applications || []);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadApps();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter]);

  async function updateApp(
    id: string,
    payload: Record<string, unknown>,
    successMsg: string
  ) {
    setSaving(true);
    try {
      const res = await fetch(`/api/applications/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Update failed");
        return;
      }
      toast.success(successMsg);
      await loadApps();
      onRefreshDashboard();
      if (activeApp?.id === id) {
        setActiveApp({ ...activeApp, ...data.application });
      }
    } finally {
      setSaving(false);
    }
  }

  const filtered = applications.filter((a) => {
    if (!searchQ.trim()) return true;
    const hay = `${a.job?.title} ${a.job?.company} ${a.application_status}`.toLowerCase();
    return hay.includes(searchQ.toLowerCase());
  });

  const statusBadgeVariant = (s: ApplicationStatus) => {
    if (s === "Applied" || s === "Offer Received") return "emerald" as const;
    if (s === "Interview" || s === "Ready to Apply") return "blue" as const;
    if (s === "Application Failed" || s === "Rejected") return "rose" as const;
    return "amber" as const;
  };

  return (
    <div className="space-y-5">
      <Card>
        <CardContent className="p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            <Input
              placeholder="Search company or job title..."
              className="max-w-xs"
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
            />
            <Select
              className="w-48"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All Statuses</option>
              {APPLICATION_STATUSES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </Select>
          </div>

          <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-800 p-1">
            <Button
              size="sm"
              variant={viewMode === "table" ? "primary" : "ghost"}
              onClick={() => setViewMode("table")}
            >
              <TableIcon className="h-3.5 w-3.5" /> Table
            </Button>
            <Button
              size="sm"
              variant={viewMode === "kanban" ? "primary" : "ghost"}
              onClick={() => setViewMode("kanban")}
            >
              <Kanban className="h-3.5 w-3.5" /> Kanban
            </Button>
          </div>
        </CardContent>
      </Card>

      {loading ? (
        <div className="py-12 text-center text-sm text-slate-500">Loading applications...</div>
      ) : filtered.length === 0 ? (
        <Card>
          <CardContent className="p-10 text-center text-sm text-slate-500">
            No applications prepared yet. Go to <strong>Find Jobs</strong> and click <strong>Prepare Application</strong> on any matched opportunity.
          </CardContent>
        </Card>
      ) : viewMode === "table" ? (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-xs uppercase text-slate-500">
                <tr>
                  <th className="p-4">Role & Company</th>
                  <th className="p-4">Method</th>
                  <th className="p-4">Status</th>
                  <th className="p-4">Updated</th>
                  <th className="p-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {filtered.map((app) => (
                  <tr key={app.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                    <td className="p-4">
                      <p className="font-semibold">{app.job?.title}</p>
                      <p className="text-xs text-slate-500">{app.job?.company} • {app.job?.location}</p>
                    </td>
                    <td className="p-4 text-xs capitalize">{app.submission_method.replace("_", " ")}</td>
                    <td className="p-4">
                      <Badge variant={statusBadgeVariant(app.application_status)}>
                        {app.application_status}
                      </Badge>
                    </td>
                    <td className="p-4 text-xs text-slate-500">
                      {formatRelativeDate(app.submitted_at || app.updated_at)}
                    </td>
                    <td className="p-4 text-right space-x-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setActiveApp(app);
                          setCoverLetterEdit(app.cover_letter);
                          setConfirmationRef(app.submission_reference || "");
                        }}
                      >
                        Review & Apply
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-3 xl:grid-cols-6 overflow-x-auto">
          {KANBAN_COLUMNS.map((col) => {
            const colItems = filtered.filter((a) => a.application_status === col);
            return (
              <div
                key={col}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/60 dark:bg-[#0B1324]/70 p-3 space-y-2.5 min-h-[260px]"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold">{col}</span>
                  <Badge variant="slate">{colItems.length}</Badge>
                </div>
                {colItems.map((app) => (
                  <button
                    key={app.id}
                    type="button"
                    onClick={() => {
                      setActiveApp(app);
                      setCoverLetterEdit(app.cover_letter);
                      setConfirmationRef(app.submission_reference || "");
                    }}
                    className="w-full text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#070D1B] p-3 hover:border-emerald-500/50 transition cursor-pointer"
                  >
                    <p className="text-xs font-semibold line-clamp-1">{app.job?.title}</p>
                    <p className="text-[11px] text-emerald-500 truncate">{app.job?.company}</p>
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      )}

      {/* Review & Submission Drawer Modal */}
      {activeApp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <Card className="w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <CardHeader className="flex flex-row items-start justify-between">
              <div>
                <CardTitle>{activeApp.job?.title}</CardTitle>
                <CardDescription>
                  {activeApp.job?.company} • Status: <strong>{activeApp.application_status}</strong>
                </CardDescription>
              </div>
              <button type="button" onClick={() => setActiveApp(null)}>
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap gap-2">
                {activeApp.resumeSignedUrl && (
                  <a href={activeApp.resumeSignedUrl} target="_blank" rel="noreferrer">
                    <Button size="sm" variant="secondary">
                      <FileDown className="h-3.5 w-3.5" /> Download Tailored Resume PDF
                    </Button>
                  </a>
                )}
                {activeApp.job?.application_url && (
                  <a href={activeApp.job.application_url} target="_blank" rel="noreferrer">
                    <Button size="sm" variant="outline">
                      Open Official Application Page <ExternalLink className="h-3.5 w-3.5" />
                    </Button>
                  </a>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold">Tailored Cover Letter</label>
                <Textarea
                  className="min-h-[160px]"
                  value={coverLetterEdit}
                  onChange={(e) => setCoverLetterEdit(e.target.value)}
                />
                <Button
                  size="sm"
                  variant="outline"
                  loading={saving}
                  onClick={() =>
                    updateApp(
                      activeApp.id,
                      { action: "update_draft", cover_letter: coverLetterEdit },
                      "Cover letter draft updated."
                    )
                  }
                >
                  Save Cover Letter Edits
                </Button>
              </div>

              {activeApp.prepared_answers?.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold">Prepared Application Answers</p>
                  {activeApp.prepared_answers.map((qa, i) => (
                    <div key={i} className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">{qa.question}</span>
                        {qa.requires_user_review && <Badge variant="amber">User Review Required</Badge>}
                      </div>
                      <p className="text-slate-600 dark:text-slate-300">{qa.answer}</p>
                    </div>
                  ))}
                </div>
              )}

              <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-3">
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input
                    placeholder="Confirmation ID / Reference (optional)"
                    value={confirmationRef}
                    onChange={(e) => setConfirmationRef(e.target.value)}
                  />
                  <Select
                    value={activeApp.application_status}
                    onChange={(e) =>
                      updateApp(
                        activeApp.id,
                        { action: "update_status", status: e.target.value },
                        `Status updated to ${e.target.value}`
                      )
                    }
                  >
                    {APPLICATION_STATUSES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </Select>
                </div>

                <div className="flex flex-wrap gap-2">
                  {activeApp.application_status === "Awaiting Approval" && (
                    <Button
                      variant="secondary"
                      loading={saving}
                      onClick={() =>
                        updateApp(activeApp.id, { action: "approve" }, "Application approved!")
                      }
                    >
                      Approve & Open Workflow
                    </Button>
                  )}
                  {activeApp.application_status !== "Applied" && (
                    <Button
                      loading={saving}
                      onClick={() =>
                        updateApp(
                          activeApp.id,
                          {
                            action: "mark_applied",
                            submission_reference: confirmationRef || undefined,
                          },
                          "Application recorded as Applied!"
                        )
                      }
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Confirm Submitted (Mark Applied)
                    </Button>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
