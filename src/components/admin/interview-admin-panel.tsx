"use client";

import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Eye,
  EyeOff,
  GraduationCap,
  Mic,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Select, Switch } from "@/components/ui/primitives";
import { INTERVIEW_LANGUAGES } from "@/lib/interview/languages";
import type {
  AvatarProviderType,
  SttProviderType,
  SuperadminInterviewConfig,
  TtsProviderType,
} from "@/types/database";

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

interface SecretsMasked {
  tts_api_key: { configured: boolean; masked: string };
  stt_api_key: { configured: boolean; masked: string };
  avatar_api_key: { configured: boolean; masked: string };
  custom_tts_endpoint?: string;
  custom_avatar_endpoint?: string;
}

interface AdminInterviewResponse {
  config: SuperadminInterviewConfig;
  secretsMasked?: SecretsMasked;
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

  // Encrypted Secret Inputs (never prefilled with raw keys)
  const [ttsApiKey, setTtsApiKey] = useState("");
  const [sttApiKey, setSttApiKey] = useState("");
  const [avatarApiKey, setAvatarApiKey] = useState("");
  const [customTtsEndpoint, setCustomTtsEndpoint] = useState("");
  const [customAvatarEndpoint, setCustomAvatarEndpoint] = useState("");
  const [showKeys, setShowKeys] = useState(false);
  const [testingTarget, setTestingTarget] = useState<"tts" | "stt" | "avatar" | null>(null);
  const [testResults, setTestResults] = useState<
    Record<string, { ok: boolean; latencyMs?: number; details?: string; error?: string }>
  >({});

  async function reload() {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/interview");
      if (res.ok) {
        const json = (await res.json()) as AdminInterviewResponse;
        setData(json);
        setConfig(json.config);
        setCustomTtsEndpoint(json.secretsMasked?.custom_tts_endpoint || "");
        setCustomAvatarEndpoint(json.secretsMasked?.custom_avatar_endpoint || "");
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
          setCustomTtsEndpoint(json.secretsMasked?.custom_tts_endpoint || "");
          setCustomAvatarEndpoint(json.secretsMasked?.custom_avatar_endpoint || "");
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
        body: JSON.stringify({
          action: "save_config",
          ...config,
          ...(ttsApiKey.trim() ? { tts_api_key: ttsApiKey.trim() } : {}),
          ...(sttApiKey.trim() ? { stt_api_key: sttApiKey.trim() } : {}),
          ...(avatarApiKey.trim() ? { avatar_api_key: avatarApiKey.trim() } : {}),
          custom_tts_endpoint: customTtsEndpoint.trim(),
          custom_avatar_endpoint: customAvatarEndpoint.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error || "Could not save Interview Coach settings");
        return;
      }
      setConfig(json.config);
      setTtsApiKey("");
      setSttApiKey("");
      setAvatarApiKey("");
      toast.success("Interview Coach voice, avatar & platform configuration saved");
      await reload();
    } finally {
      setSaving(false);
    }
  }

  async function handleTestProvider(target: "tts" | "stt" | "avatar") {
    setTestingTarget(target);
    try {
      const res = await fetch("/api/admin/interview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "test_provider", testTarget: target }),
      });
      const json = await res.json();
      setTestResults((prev) => ({ ...prev, [target]: json }));
      if (json.ok) {
        toast.success(json.details || `${target.toUpperCase()} provider verified`);
      } else {
        toast.error(json.error || `${target.toUpperCase()} provider check failed`);
      }
    } finally {
      setTestingTarget(null);
    }
  }

  async function handleClearSecrets() {
    const res = await fetch("/api/admin/interview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "clear_secrets" }),
    });
    if (res.ok) {
      toast.success("Cleared Interview Voice/Avatar API keys");
      await reload();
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

  const supportedLangs = config.supported_languages || INTERVIEW_LANGUAGES.map((l) => l.code);
  const secretsMasked = data.secretsMasked;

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
            <p className="text-xs text-slate-500">Mock & Live Sessions</p>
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
        {/* Global Switches & Limits */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <GraduationCap className="h-5 w-5 text-emerald-500" />
              Interview Coach Global Controls
            </CardTitle>
            <CardDescription>Enable/disable Interview Coach modules, voice settings & session caps</CardDescription>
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

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 text-xs">
              <div>
                <label className="text-slate-500">Default Duration (m)</label>
                <Input
                  type="number"
                  min={5}
                  max={60}
                  value={config.default_duration_minutes ?? 15}
                  onChange={(e) =>
                    setConfig({ ...config, default_duration_minutes: Number(e.target.value) || 15 })
                  }
                />
              </div>
              <div>
                <label className="text-slate-500">Default Qs</label>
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

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="text-slate-500">Voice Rate ({(config.voice_rate ?? 1).toFixed(2)}x)</label>
                <Input
                  type="number"
                  step={0.05}
                  min={0.7}
                  max={1.5}
                  value={config.voice_rate ?? 1.0}
                  onChange={(e) =>
                    setConfig({ ...config, voice_rate: Number(e.target.value) || 1.0 })
                  }
                />
              </div>
              <div>
                <label className="text-slate-500">Preferred AI Model Override (Optional)</label>
                <Input
                  value={config.preferred_ai_model ?? ""}
                  onChange={(e) => setConfig({ ...config, preferred_ai_model: e.target.value })}
                  placeholder="Auto (OpenRouter -> Groq -> Gemini)"
                />
              </div>
            </div>

            <div className="pt-2 space-y-2 text-xs">
              <p className="font-semibold text-slate-500">Supported Languages ({supportedLangs.length})</p>
              <div className="flex flex-wrap gap-1.5">
                {INTERVIEW_LANGUAGES.map((lang) => {
                  const enabled = supportedLangs.includes(lang.code);
                  return (
                    <button
                      key={lang.code}
                      type="button"
                      onClick={() =>
                        setConfig({
                          ...config,
                          supported_languages: enabled
                            ? supportedLangs.filter((c) => c !== lang.code)
                            : [...supportedLangs, lang.code],
                        })
                      }
                      className={`rounded-full px-2.5 py-0.5 border text-[11px] transition ${
                        enabled
                          ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
                          : "border-slate-300 dark:border-slate-700 text-slate-500"
                      }`}
                    >
                      {lang.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2 pt-2 flex-wrap">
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

        {/* Voice, Speech Recognition & Avatar Provider Configuration */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Mic className="h-5 w-5 text-sky-500" />
                  Avatar, TTS & Speech Recognition Providers
                </CardTitle>
                <CardDescription>
                  Free browser-native defaults with optional server-encrypted external provider keys
                </CardDescription>
              </div>
              <Button size="sm" variant="ghost" onClick={() => setShowKeys((s) => !s)}>
                {showKeys ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="text-slate-500 block mb-1">TTS Provider</label>
                <Select
                  value={config.tts_provider || "browser_speech"}
                  onChange={(e) =>
                    setConfig({ ...config, tts_provider: e.target.value as TtsProviderType })
                  }
                >
                  <option value="browser_speech">Browser Speech (Free)</option>
                  <option value="openai_tts">OpenAI TTS</option>
                  <option value="elevenlabs">ElevenLabs</option>
                  <option value="custom_tts">Custom HTTP TTS</option>
                </Select>
              </div>
              <div>
                <label className="text-slate-500 block mb-1">Speech Recognition (STT)</label>
                <Select
                  value={config.stt_provider || "browser_speech"}
                  onChange={(e) =>
                    setConfig({ ...config, stt_provider: e.target.value as SttProviderType })
                  }
                >
                  <option value="browser_speech">Browser SpeechRec (Free)</option>
                  <option value="groq_whisper">Groq Whisper v3 Turbo</option>
                  <option value="openai_whisper">OpenAI Whisper</option>
                </Select>
              </div>
              <div>
                <label className="text-slate-500 block mb-1">Coach Avatar Engine</label>
                <Select
                  value={config.avatar_provider || "benzwell_live_2d"}
                  onChange={(e) =>
                    setConfig({ ...config, avatar_provider: e.target.value as AvatarProviderType })
                  }
                >
                  <option value="benzwell_live_2d">BENZWELL Live 2D (Free)</option>
                  <option value="heygen_streaming">HeyGen Streaming (Optional)</option>
                  <option value="d_id_stream">D-ID Stream (Optional)</option>
                  <option value="custom_avatar">Custom Avatar Endpoint</option>
                </Select>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="text-slate-500 block mb-1">Default Female Voice Label</label>
                <Input
                  value={config.default_voice_female ?? ""}
                  onChange={(e) => setConfig({ ...config, default_voice_female: e.target.value })}
                />
              </div>
              <div>
                <label className="text-slate-500 block mb-1">Default Male Voice Label</label>
                <Input
                  value={config.default_voice_male ?? ""}
                  onChange={(e) => setConfig({ ...config, default_voice_male: e.target.value })}
                />
              </div>
            </div>

            {/* Encrypted API Key Inputs (Masked server-side) */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-3">
              <p className="font-semibold flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-emerald-500" />
                Server-Encrypted Provider Keys (Never Sent to Browser)
              </p>

              <div className="space-y-2">
                <div>
                  <div className="flex justify-between mb-1">
                    <label className="text-slate-500">TTS Provider API Key</label>
                    {secretsMasked?.tts_api_key.configured && (
                      <Badge variant="emerald">Saved: {secretsMasked.tts_api_key.masked}</Badge>
                    )}
                  </div>
                  <Input
                    type={showKeys ? "text" : "password"}
                    value={ttsApiKey}
                    onChange={(e) => setTtsApiKey(e.target.value)}
                    placeholder="Enter new TTS key to update..."
                  />
                </div>

                <div>
                  <div className="flex justify-between mb-1">
                    <label className="text-slate-500">STT Provider API Key (optional for Groq)</label>
                    {secretsMasked?.stt_api_key.configured && (
                      <Badge variant="emerald">Saved: {secretsMasked.stt_api_key.masked}</Badge>
                    )}
                  </div>
                  <Input
                    type={showKeys ? "text" : "password"}
                    value={sttApiKey}
                    onChange={(e) => setSttApiKey(e.target.value)}
                    placeholder="Enter new STT key to update..."
                  />
                </div>

                <div>
                  <div className="flex justify-between mb-1">
                    <label className="text-slate-500">External Avatar API Key (optional)</label>
                    {secretsMasked?.avatar_api_key.configured && (
                      <Badge variant="emerald">Saved: {secretsMasked.avatar_api_key.masked}</Badge>
                    )}
                  </div>
                  <Input
                    type={showKeys ? "text" : "password"}
                    value={avatarApiKey}
                    onChange={(e) => setAvatarApiKey(e.target.value)}
                    placeholder="Enter new Avatar key to update..."
                  />
                </div>

                {config.tts_provider === "custom_tts" && (
                  <Input
                    value={customTtsEndpoint}
                    onChange={(e) => setCustomTtsEndpoint(e.target.value)}
                    placeholder="https://your-tts-service.example/speak"
                  />
                )}
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  size="sm"
                  variant="secondary"
                  loading={testingTarget === "tts"}
                  onClick={() => handleTestProvider("tts")}
                >
                  Test TTS
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={testingTarget === "stt"}
                  onClick={() => handleTestProvider("stt")}
                >
                  Test STT
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={testingTarget === "avatar"}
                  onClick={() => handleTestProvider("avatar")}
                >
                  Test Avatar
                </Button>
                <Button size="sm" variant="ghost" onClick={handleClearSecrets}>
                  <Trash2 className="h-3.5 w-3.5 text-rose-500" /> Clear Keys
                </Button>
              </div>

              {Object.entries(testResults).map(([target, res]) => (
                <div
                  key={target}
                  className="rounded-lg bg-slate-50 dark:bg-[#081020] p-2 flex items-center justify-between gap-2"
                >
                  <span className="flex items-center gap-1.5">
                    {res.ok ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
                    )}
                    <strong>{target.toUpperCase()}:</strong> {res.details || res.error}
                  </span>
                  {typeof res.latencyMs === "number" && (
                    <span className="text-slate-500">{res.latencyMs}ms</span>
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Generation & Reminder Error Logs */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-amber-500" />
            Generation & Reminder Error Logs
          </CardTitle>
          <CardDescription>Recent failures reported by preparation kits or reminder deliveries</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-xs max-h-80 overflow-y-auto">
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
  );
}
