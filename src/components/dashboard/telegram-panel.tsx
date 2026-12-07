"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Link2Off,
  Loader2,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Switch } from "@/components/ui/primitives";
import { formatRelativeDate } from "@/lib/utils";
import type { NotificationPreferences, TelegramConnection } from "@/types/database";

interface TelegramReportRow {
  id: string;
  report_type: string;
  report_content: string;
  delivery_status: string;
  error_message: string | null;
  sent_at: string;
}

interface GeneratedLinkState {
  token: string;
  qrDataUrl: string;
  deepLink: string;
  expiresAt: string;
  botUsername: string;
}

function formatCountdown(msRemaining: number): string {
  if (msRemaining <= 0) return "Expired";
  const totalSec = Math.floor(msRemaining / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

interface TelegramPanelProps {
  onRefreshDashboard?: () => void | Promise<void>;
}

export function TelegramPanel({ onRefreshDashboard }: TelegramPanelProps) {
  const [connection, setConnection] = useState<TelegramConnection | null>(null);
  const [prefs, setPrefs] = useState<Partial<NotificationPreferences>>({
    telegram_daily_enabled: true,
    report_time: "09:00",
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    include_job_details: true,
    include_failed_apps: true,
    include_dream_companies: true,
    include_stats: true,
    instant_alerts_enabled: false,
  });
  const [reports, setReports] = useState<TelegramReportRow[]>([]);
  const [botUsername, setBotUsername] = useState<string>("");
  const [botConfigured, setBotConfigured] = useState<boolean>(false);
  const [webhookConfigured, setWebhookConfigured] = useState<boolean>(false);

  const [generatedLink, setGeneratedLink] = useState<GeneratedLinkState | null>(null);
  const [remainingMs, setRemainingMs] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [testing, setTesting] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [copiedField, setCopiedField] = useState<"token" | "link" | null>(null);

  const wasConnectedRef = useRef<boolean>(false);

  const applyStatusPayload = useCallback(
    (data: {
      connection?: TelegramConnection | null;
      preferences?: Partial<NotificationPreferences> | null;
      reports?: TelegramReportRow[];
      botUsername?: string;
      botConfigured?: boolean;
      webhookConfigured?: boolean;
    }) => {
      const nextConn = data.connection ?? null;
      const isNowConnected = Boolean(nextConn?.connected && nextConn.is_active !== false);

      if (!wasConnectedRef.current && isNowConnected) {
        toast.success("Telegram Connected Successfully!");
        setGeneratedLink(null);
        setRemainingMs(0);
        void onRefreshDashboard?.();
      }
      wasConnectedRef.current = isNowConnected;

      setConnection(nextConn);
      if (data.preferences) setPrefs(data.preferences);
      setReports(data.reports || []);
      setBotUsername(data.botUsername || "");
      setBotConfigured(Boolean(data.botConfigured));
      setWebhookConfigured(Boolean(data.webhookConfigured));
    },
    [onRefreshDashboard]
  );

  const loadStatus = useCallback(async () => {
    const res = await fetch("/api/telegram/link", { cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();
    applyStatusPayload(data);
    return data;
  }, [applyStatusPayload]);

  useEffect(() => {
    let active = true;
    fetch("/api/telegram/link", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        applyStatusPayload(data);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [applyStatusPayload]);

  // Countdown timer + automatic 3-second polling while awaiting Telegram verification
  useEffect(() => {
    if (!generatedLink) return;

    const expiryTime = new Date(generatedLink.expiresAt).getTime();
    const tick = () => {
      const left = expiryTime - Date.now();
      setRemainingMs(Math.max(0, left));
    };

    const countdownId = window.setInterval(tick, 1000);
    const pollId = window.setInterval(() => {
      if (expiryTime - Date.now() > 0) {
        void loadStatus();
      }
    }, 3000);

    return () => {
      window.clearInterval(countdownId);
      window.clearInterval(pollId);
    };
  }, [generatedLink, loadStatus]);

  async function generateConnectionToken() {
    setGenerating(true);
    try {
      const res = await fetch("/api/telegram/link", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Unable to generate Telegram verification link");
        return;
      }
      setGeneratedLink({
        token: data.token,
        qrDataUrl: data.qrDataUrl,
        deepLink: data.deepLink,
        expiresAt: data.expiresAt,
        botUsername: data.botUsername || botUsername,
      });
      setRemainingMs(Math.max(0, new Date(data.expiresAt).getTime() - Date.now()));
      toast.success("Unique verification token generated (expires in 10 minutes).");
    } finally {
      setGenerating(false);
    }
  }

  async function copyText(value: string, field: "token" | "link") {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      toast.success(field === "token" ? "Verification token copied." : "Telegram link copied.");
      window.setTimeout(() => setCopiedField(null), 2000);
    } catch {
      toast.error("Could not copy to clipboard.");
    }
  }

  async function sendTestReport() {
    setTesting(true);
    try {
      const res = await fetch("/api/telegram/test-user", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to send test report");
        return;
      }
      toast.success("Test report sent to your Telegram!");
      await loadStatus();
    } finally {
      setTesting(false);
    }
  }

  async function savePreferences() {
    setSavingPrefs(true);
    try {
      const res = await fetch("/api/telegram/link", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(prefs),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        toast.error(d.error || "Failed to update notification preferences");
        return;
      }
      toast.success("Telegram notification preferences saved.");
    } finally {
      setSavingPrefs(false);
    }
  }

  async function handleDisconnect() {
    setDisconnecting(true);
    try {
      const res = await fetch("/api/telegram/link", { method: "DELETE" });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        toast.error(d.error || "Failed to disconnect Telegram");
        return;
      }
      wasConnectedRef.current = false;
      setConfirmDisconnect(false);
      setGeneratedLink(null);
      toast.success("Telegram disconnected. Historical reports are preserved.");
      await loadStatus();
      await onRefreshDashboard?.();
    } finally {
      setDisconnecting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-emerald-500" />
      </div>
    );
  }

  const isConnected = Boolean(connection?.connected && connection?.is_active !== false);
  const isTokenExpired = Boolean(generatedLink && remainingMs <= 0);

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Bot className="h-5 w-5 text-emerald-500" />
                Telegram Account Verification
              </CardTitle>
              <CardDescription>
                {botUsername
                  ? `Official Bot: @${botUsername}`
                  : "Connect with BENZWELL AI Bot for daily summaries and instant bot commands."}
              </CardDescription>
            </div>
            <Badge variant={isConnected ? "emerald" : "slate"}>
              {isConnected ? "Connected" : "Not Connected"}
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {!botConfigured ? (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-300 space-y-1.5">
              <p className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4" /> Bot Configuration Pending
              </p>
              <p className="text-xs leading-relaxed">
                The centralized Telegram Bot Token and Username must be configured in the Superadmin
                Control Plane before users can link their accounts.
              </p>
            </div>
          ) : isConnected ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm space-y-1.5">
                <div className="flex items-center gap-2 font-semibold text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="h-4 w-4" />
                  Telegram Connected Successfully
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Linked account:{" "}
                  <strong className="text-slate-900 dark:text-white">
                    {connection?.telegram_username
                      ? `@${connection.telegram_username}`
                      : connection?.telegram_first_name || "Verified Telegram Chat"}
                  </strong>
                  {botUsername ? ` • Bot: @${botUsername}` : ""}
                </p>
                <p className="text-xs text-slate-500">
                  Connected since: {formatRelativeDate(connection?.connected_at)}
                </p>
                {connection?.last_error && (
                  <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">
                    Last delivery note: {connection.last_error}
                  </p>
                )}
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1.5 text-slate-600 dark:text-slate-300">
                <p className="font-semibold text-slate-900 dark:text-white">Available Bot Commands</p>
                <p>
                  <code>/status</code> • <code>/report</code> • <code>/jobs</code> •{" "}
                  <code>/applications</code> • <code>/pause</code> • <code>/resume</code> •{" "}
                  <code>/help</code>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button onClick={sendTestReport} disabled={testing}>
                  {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  Send Test Report
                </Button>
                {!confirmDisconnect ? (
                  <Button
                    variant="outline"
                    onClick={() => setConfirmDisconnect(true)}
                  >
                    <Link2Off className="h-4 w-4" /> Disconnect Telegram
                  </Button>
                ) : (
                  <div className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5">
                    <span className="text-xs text-red-600 dark:text-red-400 font-medium">
                      Confirm disconnect?
                    </span>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={handleDisconnect}
                      disabled={disconnecting}
                    >
                      {disconnecting ? "Disconnecting..." : "Yes, Disconnect"}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setConfirmDisconnect(false)}
                      disabled={disconnecting}
                    >
                      Cancel
                    </Button>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {!webhookConfigured && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                  Note: Webhook registration has not been confirmed yet in Superadmin Telegram Config.
                  Make sure the Telegram webhook is registered so <code>/start</code> messages verify automatically.
                </div>
              )}

              {!generatedLink ? (
                <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-5 text-center space-y-3">
                  <ShieldCheck className="h-8 w-8 mx-auto text-emerald-500" />
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">Secure Single-Use Token Verification</p>
                    <p className="text-xs text-slate-500 max-w-sm mx-auto">
                      Click Connect Telegram to generate a cryptographically secure, 10-minute verification
                      token and QR code bound specifically to your BENZWELL AI account.
                    </p>
                  </div>
                  <Button onClick={generateConnectionToken} disabled={generating}>
                    {generating ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <QrCode className="h-4 w-4" />
                    )}
                    Connect Telegram
                  </Button>
                </div>
              ) : (
                <div className="space-y-4 rounded-xl border border-slate-200 dark:border-slate-800 p-4 bg-slate-50/70 dark:bg-slate-900/40">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-medium">
                      {isTokenExpired ? (
                        <span className="text-red-500 flex items-center gap-1.5">
                          <AlertTriangle className="h-3.5 w-3.5" /> Verification token expired
                        </span>
                      ) : (
                        <span className="text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Waiting for Telegram verification...
                        </span>
                      )}
                    </div>
                    <Badge variant={isTokenExpired ? "rose" : "amber"}>
                      <Clock className="h-3 w-3" />{" "}
                      {isTokenExpired ? "Expired" : `Expires in ${formatCountdown(remainingMs)}`}
                    </Badge>
                  </div>

                  <div className="flex flex-col sm:flex-row items-center gap-4">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={generatedLink.qrDataUrl}
                      alt="Telegram connection QR code"
                      className="h-44 w-44 rounded-xl border border-slate-200 bg-white p-2 shadow-sm shrink-0"
                    />
                    <div className="flex-1 w-full space-y-3 text-xs">
                      <div>
                        <p className="text-slate-500 mb-1">Unique Verification Token (10 min • single-use)</p>
                        <div className="flex items-center gap-1.5">
                          <code className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-mono text-xs font-semibold tracking-wider">
                            {generatedLink.token}
                          </code>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => copyText(generatedLink.token, "token")}
                            aria-label="Copy verification token"
                          >
                            {copiedField === "token" ? (
                              <Check className="h-3.5 w-3.5 text-emerald-500" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </Button>
                        </div>
                      </div>

                      <div className="space-y-1 text-slate-600 dark:text-slate-300">
                        <p className="font-semibold text-slate-900 dark:text-white">How to connect:</p>
                        <ol className="list-decimal pl-4 space-y-1">
                          <li>
                            Click <strong>Open in Telegram</strong> below or scan the QR code with your phone.
                          </li>
                          <li>
                            Press <strong>Start</strong> in Telegram with <strong>@{generatedLink.botUsername}</strong>{" "}
                            (or send <code>/start {generatedLink.token}</code>).
                          </li>
                          <li>This panel will automatically detect and confirm your connection.</li>
                        </ol>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    <a
                      href={generatedLink.deepLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={isTokenExpired ? "pointer-events-none opacity-50" : undefined}
                    >
                      <Button size="sm" disabled={isTokenExpired}>
                        <ExternalLink className="h-3.5 w-3.5" /> Open in Telegram
                      </Button>
                    </a>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => copyText(generatedLink.deepLink, "link")}
                    >
                      {copiedField === "link" ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      Copy Link
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={generateConnectionToken}
                      disabled={generating}
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${generating ? "animate-spin" : ""}`} />
                      Generate New Token
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void loadStatus()}
                    >
                      Check Status
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Daily Report Preferences</CardTitle>
          <CardDescription>Customize what your daily Telegram briefing contains.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium">Enable Daily Telegram Report</p>
              <p className="text-xs text-slate-500">Sent automatically once per day when jobs are evaluated.</p>
            </div>
            <Switch
              checked={Boolean(prefs.telegram_daily_enabled)}
              onCheckedChange={(v) => setPrefs((p) => ({ ...p, telegram_daily_enabled: v }))}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium">Preferred Time</label>
              <Input
                type="time"
                value={prefs.report_time || "09:00"}
                onChange={(e) => setPrefs((p) => ({ ...p, report_time: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">Timezone</label>
              <Input
                value={prefs.timezone || "UTC"}
                onChange={(e) => setPrefs((p) => ({ ...p, timezone: e.target.value }))}
              />
            </div>
          </div>

          <div className="space-y-2.5 pt-2">
            {[
              ["include_job_details", "Include top matched job details"],
              ["include_dream_companies", "Highlight Dream Company openings"],
              ["include_failed_apps", "Include items needing manual action"],
              ["include_stats", "Include cumulative application metrics"],
              ["instant_alerts_enabled", "Send instant alerts for 85%+ Dream Company matches"],
            ].map(([key, label]) => (
              <div key={key} className="flex items-center justify-between text-sm">
                <span>{label}</span>
                <Switch
                  checked={Boolean(prefs[key as keyof NotificationPreferences])}
                  onCheckedChange={(v) => setPrefs((p) => ({ ...p, [key]: v }))}
                />
              </div>
            ))}
          </div>

          <Button onClick={savePreferences} disabled={savingPrefs}>
            {savingPrefs ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Save Notification Preferences
          </Button>
        </CardContent>
      </Card>

      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle>Telegram Delivery History</CardTitle>
          <CardDescription>Logs of daily reports and test notifications sent to your Telegram.</CardDescription>
        </CardHeader>
        <CardContent>
          {reports.length === 0 ? (
            <p className="text-sm text-slate-500">No Telegram reports delivered yet.</p>
          ) : (
            <div className="space-y-2">
              {reports.map((rep) => (
                <div
                  key={rep.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 p-3 text-xs"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <Badge variant={rep.delivery_status === "sent" ? "emerald" : "rose"}>
                        {rep.delivery_status}
                      </Badge>
                      <span className="font-medium capitalize">{rep.report_type} Report</span>
                      <span className="text-slate-500">{formatRelativeDate(rep.sent_at)}</span>
                    </div>
                    {rep.error_message && <p className="mt-1 text-red-500">{rep.error_message}</p>}
                  </div>
                  <p className="text-slate-500 truncate max-w-md">
                    {rep.report_content.replace(/<[^>]+>/g, " ").slice(0, 120)}...
                  </p>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
