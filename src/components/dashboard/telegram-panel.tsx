"use client";

import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  ExternalLink,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
  Unlink,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, SetupRequiredBanner, Switch } from "@/components/ui/primitives";
import { formatRelativeDate } from "@/lib/utils";
import type { NotificationPreferences, TelegramConnection } from "@/types/database";

interface TelegramReportRow {
  id: string;
  report_date: string;
  report_type: string;
  report_content: string;
  delivery_status: string;
  error_message: string | null;
  created_at: string;
}

export function TelegramPanel({ onRefreshDashboard }: { onRefreshDashboard: () => void }) {
  const [loading, setLoading] = useState(true);
  const [botConfigured, setBotConfigured] = useState(false);
  const [botUsername, setBotUsername] = useState<string | null>(null);
  const [connection, setConnection] = useState<TelegramConnection | null>(null);
  const [prefs, setPrefs] = useState<NotificationPreferences | null>(null);
  const [reports, setReports] = useState<TelegramReportRow[]>([]);

  const [generatingQr, setGeneratingQr] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [deepLink, setDeepLink] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [sendingTest, setSendingTest] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);

  async function loadTelegramState() {
    try {
      const res = await fetch("/api/telegram/link");
      const data = await res.json();
      if (res.ok) {
        setBotConfigured(Boolean(data.botConfigured));
        setBotUsername(data.botUsername || null);
        setConnection(data.connection || null);
        setPrefs(data.preferences || null);
        setReports(data.reports || []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadTelegramState();
  }, []);

  async function handleGenerateLink() {
    setGeneratingQr(true);
    try {
      const res = await fetch("/api/telegram/link", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Could not generate Telegram connection QR");
        return;
      }
      setQrDataUrl(data.qrDataUrl);
      setDeepLink(data.deepLink);
      setExpiresAt(data.expiresAt);
      toast.success("Single-use Telegram QR code generated (valid 15 minutes).");
    } finally {
      setGeneratingQr(false);
    }
  }

  async function handleSavePreferences() {
    if (!prefs) return;
    setSavingPrefs(true);
    try {
      const res = await fetch("/api/telegram/link", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(prefs),
      });
      if (res.ok) {
        toast.success("Telegram report preferences saved.");
      } else {
        toast.error("Failed to save preferences.");
      }
    } finally {
      setSavingPrefs(false);
    }
  }

  async function handleSendTest() {
    setSendingTest(true);
    try {
      const res = await fetch("/api/telegram/test-user", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Test delivery failed.");
        return;
      }
      toast.success("Test report sent to your Telegram!");
      await loadTelegramState();
    } finally {
      setSendingTest(false);
    }
  }

  async function handleDisconnect() {
    const res = await fetch("/api/telegram/link", { method: "DELETE" });
    if (res.ok) {
      toast.success("Telegram disconnected.");
      setQrDataUrl(null);
      setDeepLink(null);
      await loadTelegramState();
      onRefreshDashboard();
    }
  }

  if (loading) {
    return <div className="py-12 text-center text-sm text-slate-500">Loading Telegram status...</div>;
  }

  return (
    <div className="space-y-6">
      {!botConfigured && (
        <SetupRequiredBanner
          title="Centralized Telegram Bot Not Configured"
          description="An administrator must configure the centralized Telegram Bot Token and Username in Superadmin Panel -> Telegram Configuration before users can connect."
          missingVars={["TELEGRAM_BOT_TOKEN", "TELEGRAM_BOT_USERNAME"]}
        />
      )}

      {!connection?.connected ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Send className="h-5 w-5 text-emerald-500" />
              Connect Telegram to Receive Daily Job Application Reports
            </CardTitle>
            <CardDescription>
              Link your Telegram securely using a single-use cryptographic deep link. BENZWELL AI never asks for your Telegram password or login codes.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="flex flex-wrap gap-3">
              <Button onClick={handleGenerateLink} loading={generatingQr} disabled={!botConfigured}>
                <QrCode className="h-4 w-4" />
                {qrDataUrl ? "Regenerate QR Code" : "Connect Telegram (Generate QR)"}
              </Button>
              <Button variant="outline" onClick={() => { loadTelegramState(); onRefreshDashboard(); }}>
                <RefreshCw className="h-4 w-4" /> Refresh Connection Status
              </Button>
            </div>

            {qrDataUrl && deepLink && (
              <div className="grid gap-6 md:grid-cols-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-6">
                <div className="flex flex-col items-center justify-center space-y-3">
                  <div className="rounded-2xl bg-white p-3 shadow-lg">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={qrDataUrl} alt="BENZWELL AI Telegram QR Code" className="h-56 w-56" />
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Expires at {expiresAt ? new Date(expiresAt).toLocaleTimeString() : "in 15 min"} • Single-use
                  </p>
                </div>

                <div className="space-y-4">
                  <div>
                    <h4 className="font-semibold text-sm">Method 1 — Scan QR Code</h4>
                    <ol className="mt-2 space-y-1.5 text-xs text-slate-600 dark:text-slate-300 list-decimal list-inside">
                      <li>Open Telegram on your phone camera or QR scanner.</li>
                      <li>Scan the QR code to open @{botUsername}.</li>
                      <li>Tap <strong>Start</strong> in Telegram to verify your token.</li>
                      <li>Click <strong>Refresh Connection Status</strong> above.</li>
                    </ol>
                  </div>

                  <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-2">
                    <h4 className="font-semibold text-sm">Method 2 — Continue Using Telegram</h4>
                    <a href={deepLink} target="_blank" rel="noreferrer" className="inline-block">
                      <Button variant="secondary">
                        Continue Using Telegram <ExternalLink className="h-4 w-4" />
                      </Button>
                    </a>
                  </div>

                  <p className="flex items-center gap-1.5 text-[11px] text-emerald-500">
                    <ShieldCheck className="h-4 w-4" /> Token is SHA-256 hashed server-side and invalidated after one use.
                  </p>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <CheckCircle2 className="h-5 w-5 text-emerald-500" />
                    Telegram Connected
                  </CardTitle>
                  <CardDescription>
                    Linked to{" "}
                    <strong>
                      {connection.telegram_username
                        ? `@${connection.telegram_username}`
                        : connection.telegram_first_name || "Telegram User"}
                    </strong>{" "}
                    • Connected {formatRelativeDate(connection.connected_at)}
                  </CardDescription>
                </div>
                <Badge variant="emerald">Active</Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <Button onClick={handleSendTest} loading={sendingTest}>
                  <Send className="h-4 w-4" /> Send Test Daily Report
                </Button>
                <Button variant="danger" onClick={handleDisconnect}>
                  <Unlink className="h-4 w-4" /> Disconnect Telegram
                </Button>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070D1B] p-4 text-xs space-y-1.5">
                <p className="font-semibold">Supported Bot Commands</p>
                <p className="text-slate-500 font-mono">
                  /status • /report • /jobs • /applications • /pause • /resume • /help
                </p>
              </div>
            </CardContent>
          </Card>

          {prefs && (
            <Card>
              <CardHeader>
                <CardTitle>Daily Report Preferences</CardTitle>
                <CardDescription>Customize what BENZWELL AI sends to your Telegram.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3.5 text-sm">
                <div className="flex items-center justify-between">
                  <span>Enable Daily Reports</span>
                  <Switch
                    checked={prefs.telegram_daily_enabled}
                    onCheckedChange={(v) => setPrefs({ ...prefs, telegram_daily_enabled: v })}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-slate-500">Report Time</label>
                    <Input
                      type="time"
                      value={prefs.report_time}
                      onChange={(e) => setPrefs({ ...prefs, report_time: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-500">Timezone</label>
                    <Input
                      value={prefs.timezone}
                      onChange={(e) => setPrefs({ ...prefs, timezone: e.target.value })}
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span>Include Top Job Details</span>
                  <Switch
                    checked={prefs.include_job_details}
                    onCheckedChange={(v) => setPrefs({ ...prefs, include_job_details: v })}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span>Include Dream Company Breakdown</span>
                  <Switch
                    checked={prefs.include_dream_companies}
                    onCheckedChange={(v) => setPrefs({ ...prefs, include_dream_companies: v })}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span>Include Failed Applications</span>
                  <Switch
                    checked={prefs.include_failed_apps}
                    onCheckedChange={(v) => setPrefs({ ...prefs, include_failed_apps: v })}
                  />
                </div>
                <Button onClick={handleSavePreferences} loading={savingPrefs} className="w-full">
                  Save Notification Preferences
                </Button>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* Delivery Log */}
      <Card>
        <CardHeader>
          <CardTitle>Telegram Report Delivery History</CardTitle>
          <CardDescription>Real notifications logged by the BENZWELL reporting engine.</CardDescription>
        </CardHeader>
        <CardContent>
          {reports.length === 0 ? (
            <p className="text-xs text-slate-500">No Telegram reports sent yet.</p>
          ) : (
            <div className="space-y-3">
              {reports.map((r) => (
                <div
                  key={r.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 text-xs space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold capitalize">{r.report_type} report • {r.report_date}</span>
                    <Badge variant={r.delivery_status === "sent" ? "emerald" : "rose"}>
                      {r.delivery_status}
                    </Badge>
                  </div>
                  <pre className="whitespace-pre-wrap font-mono text-[11px] text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-[#070D1B] p-3 rounded-lg max-h-40 overflow-y-auto">
                    {r.report_content}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
