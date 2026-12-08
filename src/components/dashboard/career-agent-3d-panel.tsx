"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Briefcase,
  Building2,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  GraduationCap,
  Info,
  LayoutGrid,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Trash2,
  Users,
  VolumeX,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Input, Select } from "@/components/ui/primitives";
import { CareerAvatarStage } from "@/components/3d/career-avatar-stage";
import type { DashboardTab } from "@/components/dashboard/dashboard-shell";
import { getCoachDisplayName } from "@/lib/interview/conversation";
import { INTERVIEW_LANGUAGES, getLanguageSpec } from "@/lib/interview/languages";
import { SpeechVisemeController } from "@/lib/interview/speech-driver";
import type { CareerWorkspaceSnapshot } from "@/lib/interview/career-assistant";
import type {
  AvatarQualityMode,
  CareerAgentMessage,
  CareerAgentState,
  CoachGender,
  ConversationTurn,
  ExperienceLevel,
  InterviewSessionRecord,
  InterviewSettingsRecord,
  SetupDifficulty,
  SetupInterviewType,
  SuperadminInterviewConfig,
} from "@/types/database";

interface SpeechRecAlt {
  transcript: string;
  confidence?: number;
}

interface SpeechRecResult {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecAlt;
}

interface SpeechRecEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecResult;
  };
}

interface SpeechRecLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: SpeechRecEvent) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

interface AgentGetResponse {
  snapshot: CareerWorkspaceSnapshot;
  adminConfig: SuperadminInterviewConfig;
  settings: InterviewSettingsRecord | null;
  messages: CareerAgentMessage[];
  sessions: InterviewSessionRecord[];
}

const CAREER_QUICK_PROMPTS = [
  "Find jobs matching my resume",
  "What are my strongest matching jobs?",
  "Which companies are hiring?",
  "What skills am I missing?",
  "Improve my resume for this job",
  "Show my application progress",
  "Find recruiters for my target companies",
  "Give me today's career report",
];

interface CareerAgent3DPanelProps {
  onNavigateTab?: (tab: DashboardTab) => void;
}

export function CareerAgent3DPanel({ onNavigateTab }: CareerAgent3DPanelProps) {
  const [loading, setLoading] = useState(true);
  const [snapshot, setSnapshot] = useState<CareerWorkspaceSnapshot | null>(null);
  const [adminConfig, setAdminConfig] = useState<SuperadminInterviewConfig | null>(null);
  const [messages, setMessages] = useState<CareerAgentMessage[]>([]);

  // Workspace UI Mode & Panels
  const [mode, setMode] = useState<"assistant" | "interview">("assistant");
  const [leftTab, setLeftTab] = useState<"overview" | "matches" | "apps" | "resume" | "recruiters">(
    "overview"
  );
  const [mobilePane, setMobilePane] = useState<"stage" | "data" | "chat">("stage");
  const [isFullscreen, setIsFullscreen] = useState(false);

  // 3D Avatar & Voice State
  const [agentState, setAgentState] = useState<CareerAgentState>("IDLE");
  const [coachGender, setCoachGender] = useState<CoachGender>("female");
  const [language, setLanguage] = useState("en");
  const [quality, setQuality] = useState<AvatarQualityMode>("balanced");
  const [prefer2d, setPrefer2d] = useState(false);
  const [modelUrl, setModelUrl] = useState<string | null>(null);
  const [mouthOpenness, setMouthOpenness] = useState(0);
  const [mouthWide, setMouthWide] = useState(0);
  const [userMicLevel, setUserMicLevel] = useState(0);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoiceName, setSelectedVoiceName] = useState("");
  const [paused, setPaused] = useState(false);

  // Speech / Mic / Transcript
  const [micActive, setMicActive] = useState(false);
  const [inputText, setInputText] = useState("");
  const [interimText, setInterimText] = useState("");
  const [lastSpokenText, setLastSpokenText] = useState(
    "Hello! Welcome back. Ready to make progress on your career today?"
  );
  const [statusError, setStatusError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [scanningJobs, setScanningJobs] = useState(false);

  // 3D AI Interview Coach Config & Live Session State
  const [interviewRole, setInterviewRole] = useState("");
  const [interviewIndustry, setInterviewIndustry] = useState("Software & Technology");
  const [interviewCompany, setInterviewCompany] = useState("");
  const [interviewExp, setInterviewExp] = useState<ExperienceLevel>("Intermediate");
  const [interviewType, setInterviewType] = useState<SetupInterviewType>("Technical");
  const [interviewDiff, setInterviewDiff] = useState<SetupDifficulty>("Medium");
  const [interviewSession, setInterviewSession] = useState<InterviewSessionRecord | null>(null);

  const speechCtrlRef = useRef<SpeechVisemeController | null>(null);
  const recRef = useRef<SpeechRecLike | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micAnalyserRafRef = useRef<number | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);
  const inFlightRef = useRef(false);

  const langSpec = useMemo(() => getLanguageSpec(language), [language]);
  const companionName = useMemo(
    () => getCoachDisplayName(language, coachGender),
    [language, coachGender]
  );

  // Sync voice list cleanly without triggering React render warnings
  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const loadVoices = () => {
      const list = window.speechSynthesis.getVoices();
      if (list.length > 0) setVoices(list);
    };
    loadVoices();
    window.speechSynthesis.addEventListener("voiceschanged", loadVoices);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", loadVoices);
  }, []);

  // Initialize SpeechVisemeController once cleanly
  useEffect(() => {
    const ctrl = new SpeechVisemeController((frame) => {
      setMouthOpenness(frame.mouthOpenness);
      setMouthWide(frame.mouthWide);
    });
    speechCtrlRef.current = ctrl;
    return () => {
      ctrl.dispose();
    };
  }, []);

  const stopMic = useCallback(() => {
    if (micAnalyserRafRef.current !== null) {
      window.cancelAnimationFrame(micAnalyserRafRef.current);
      micAnalyserRafRef.current = null;
    }
    setUserMicLevel(0);
    try {
      recRef.current?.abort();
    } catch {
      // ignore
    }
    recRef.current = null;
    if (micStreamRef.current) {
      for (const tr of micStreamRef.current.getTracks()) tr.stop();
      micStreamRef.current = null;
    }
    try {
      micCtxRef.current?.close();
    } catch {
      // ignore
    }
    micCtxRef.current = null;
    setMicActive(false);
    setInterimText("");
  }, []);

  useEffect(() => {
    return () => {
      stopMic();
    };
  }, [stopMic]);

  const speakResponse = useCallback(
    async (text: string, endState: CareerAgentState = "IDLE") => {
      if (!text.trim() || paused) return;
      stopMic();
      setLastSpokenText(text);
      setAgentState("SPEAKING");
      await speechCtrlRef.current?.speak({
        text,
        language,
        coachGender,
        rate: adminConfig?.voice_rate ?? 1.0,
        voiceNameOverride: selectedVoiceName || undefined,
        ttsProvider: adminConfig?.tts_provider,
        onComplete: () => {
          setAgentState((cur) => (cur === "PAUSED" ? "PAUSED" : endState));
        },
        onFallbackNotice: (msg) => {
          toast.info(msg);
        },
      });
    },
    [adminConfig?.tts_provider, adminConfig?.voice_rate, coachGender, language, paused, selectedVoiceName, stopMic]
  );

  const interruptSpeech = useCallback(() => {
    speechCtrlRef.current?.stop();
    setAgentState("IDLE");
  }, []);

  // Load initial workspace snapshot & persistent conversation cleanly inside useEffect
  const reloadWorkspace = useCallback(async () => {
    const res = await fetch("/api/agent");
    if (!res.ok) return;
    const json = (await res.json()) as AgentGetResponse;
    setSnapshot(json.snapshot);
    setAdminConfig(json.adminConfig);
    setMessages(json.messages || []);
    if (json.settings?.avatar_quality) setQuality(json.settings.avatar_quality);
    if (typeof json.settings?.prefer_2d_fallback === "boolean") {
      setPrefer2d(json.settings.prefer_2d_fallback);
    }
    if (json.settings?.avatar_model_url) setModelUrl(json.settings.avatar_model_url);
    setInterviewRole(
      (prev) =>
        prev ||
        json.snapshot.resumeTopRoles?.[0] ||
        json.snapshot.topMatches?.[0]?.title ||
        "Software Engineer"
    );
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/agent")
      .then((res) => (res.ok ? res.json() : null))
      .then((json: AgentGetResponse | null) => {
        if (!active) return;
        if (json) {
          setSnapshot(json.snapshot);
          setAdminConfig(json.adminConfig);
          setMessages(json.messages || []);
          if (json.settings?.avatar_quality) setQuality(json.settings.avatar_quality);
          if (typeof json.settings?.prefer_2d_fallback === "boolean") {
            setPrefer2d(json.settings.prefer_2d_fallback);
          }
          if (json.settings?.avatar_model_url) setModelUrl(json.settings.avatar_model_url);
          setInterviewRole(
            json.snapshot.resumeTopRoles?.[0] ||
              json.snapshot.topMatches?.[0]?.title ||
              "Software Engineer"
          );
          const welcome = `Hello ${json.snapshot.userName}! Ready to make progress on your career today? Ask about matching jobs, resume gaps, or switch to the 3D AI Interview Coach.`;
          setLastSpokenText(welcome);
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

  const startMicCapture = useCallback(async () => {
    setStatusError(null);
    interruptSpeech();
    setPaused(false);

    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecLike;
      webkitSpeechRecognition?: new () => SpeechRecLike;
    };
    const RecCtor = w.SpeechRecognition || w.webkitSpeechRecognition;

    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
    } catch {
      setStatusError("Microphone permission denied. Type your message below instead.");
      setAgentState("ERROR");
      return;
    }

    // Live audio input analyzer so the 3D companion reacts when user speaks
    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      micCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      src.connect(analyser);
      const bins = new Uint8Array(analyser.frequencyBinCount);

      const meterLoop = () => {
        if (!micStreamRef.current) return;
        analyser.getByteFrequencyData(bins);
        const avg = bins.reduce((a, b) => a + b, 0) / Math.max(1, bins.length * 110);
        setUserMicLevel(Math.min(1, avg));
        micAnalyserRafRef.current = window.requestAnimationFrame(meterLoop);
      };
      micAnalyserRafRef.current = window.requestAnimationFrame(meterLoop);
    } catch {
      // Optional metering fallback
    }

    setMicActive(true);
    setAgentState("LISTENING");

    if (!RecCtor) {
      toast.info("Browser speech recognition unavailable; type or edit message below.");
      return;
    }

    const rec = new RecCtor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = langSpec.bcp47;
    recRef.current = rec;

    rec.onresult = (ev: SpeechRecEvent) => {
      let finals = "";
      let interims = "";
      for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
        const res = ev.results[i];
        const alt = res[0];
        if (!alt) continue;
        if (res.isFinal) finals += `${alt.transcript} `;
        else interims += alt.transcript;
      }
      setInterimText(interims);
      if (finals.trim()) {
        setInputText((prev) => `${prev ? `${prev.trim()} ` : ""}${finals.trim()}`);
      }
    };
    rec.onerror = (ev) => {
      if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
        setStatusError("Microphone permission denied.");
        setAgentState("ERROR");
        stopMic();
      }
    };
    rec.onend = () => {
      setInterimText("");
    };
    try {
      rec.start();
    } catch {
      toast.info("Could not start microphone transcription; type directly cleanly.");
    }
  }, [interruptSpeech, langSpec.bcp47, stopMic]);

  const handleSendCareerQuery = useCallback(
    async (customMessage?: string) => {
      if (inFlightRef.current) return;
      const text = (customMessage ?? `${inputText} ${interimText}`).replace(/\s+/g, " ").trim();
      if (!text) return;

      inFlightRef.current = true;
      setSending(true);
      setStatusError(null);
      stopMic();
      interruptSpeech();
      setAgentState("THINKING");
      if (!customMessage) setInputText("");

      try {
        const res = await fetch("/api/agent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "chat",
            message: text,
            language,
          }),
        });
        const json = await res.json();
        if (!res.ok) {
          setStatusError(json.error || "Career assistant could not respond.");
          setAgentState("ERROR");
          return;
        }
        if (json.messages) setMessages(json.messages);
        if (json.snapshot) setSnapshot(json.snapshot);

        const assistantMsg = json.assistantMessage as CareerAgentMessage;
        const moodState: CareerAgentState =
          assistantMsg.mood === "success" ? "SUCCESS" : "IDLE";

        if (assistantMsg.text) {
          await speakResponse(assistantMsg.text, moodState);
        } else {
          setAgentState(moodState);
        }
      } catch (err) {
        setStatusError(err instanceof Error ? err.message : "Network connection failed.");
        setAgentState("ERROR");
      } finally {
        setSending(false);
        inFlightRef.current = false;
      }
    },
    [inputText, interimText, interruptSpeech, language, speakResponse, stopMic]
  );

  const handleScanJobs = async () => {
    setScanningJobs(true);
    interruptSpeech();
    setAgentState("THINKING");
    try {
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "scan_jobs" }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error || "Scan could not run");
        setAgentState("ERROR");
        return;
      }
      if (json.snapshot) setSnapshot(json.snapshot);
      if (json.assistantMessage) {
        setMessages((prev) => [...prev, json.assistantMessage]);
        await speakResponse(json.assistantMessage.text, "SUCCESS");
      }
      setLeftTab("matches");
    } finally {
      setScanningJobs(false);
    }
  };

  const handleStart3DInterview = async (overrideJob?: { title: string; company: string; jobId?: string }) => {
    const role = (overrideJob?.title || interviewRole).trim();
    if (!role) {
      toast.error("Please select or enter a Job Title first.");
      return;
    }
    setMode("interview");
    setMobilePane("stage");
    setSending(true);
    setAgentState("THINKING");
    stopMic();
    interruptSpeech();

    try {
      const res = await fetch("/api/interview/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          liveMode: true,
          jobId: overrideJob?.jobId ?? null,
          jobTitle: role,
          companyName: (overrideJob?.company || interviewCompany).trim() || undefined,
          industry: interviewIndustry.trim() || undefined,
          mode: "voice",
          durationMinutes: 15,
          coachGender,
          language,
          experienceLevel: interviewExp,
          setupDifficulty: interviewDiff,
          setupInterviewType: interviewType,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.session) {
        setStatusError(json.error || "Could not start 3D mock interview.");
        setAgentState("ERROR");
        return;
      }
      setInterviewSession(json.session);
      const opening =
        json.openingTurn?.text ||
        "Let's begin your mock interview. I'll ask you questions one at a time. Could you briefly introduce yourself?";
      await speakResponse(opening, "IDLE");
    } finally {
      setSending(false);
    }
  };

  const handleSubmitInterviewAnswer = async () => {
    if (!interviewSession || inFlightRef.current) return;
    const text = `${inputText} ${interimText}`.replace(/\s+/g, " ").trim();
    if (!text) return;

    inFlightRef.current = true;
    setSending(true);
    setStatusError(null);
    stopMic();
    interruptSpeech();
    setAgentState("THINKING");
    setInputText("");

    try {
      const res = await fetch(`/api/interview/sessions/${interviewSession.id}/turn`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          answerText: text,
          answerMode: micActive ? "voice" : "text",
          retainAudioConsent: false,
          elapsedMinutes: 2,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusError(json.error || "Could not process interview response.");
        setAgentState("ERROR");
        return;
      }
      if (json.session) setInterviewSession(json.session);
      if (json.completed) {
        await speakResponse(
          json.coachTurn?.text ||
            "Your interview session is complete. I've prepared your performance report.",
          "SUCCESS"
        );
        await reloadWorkspace();
      } else if (json.coachTurn?.text) {
        await speakResponse(json.coachTurn.text, "IDLE");
      }
    } finally {
      setSending(false);
      inFlightRef.current = false;
    }
  };

  const handleEnd3DInterview = async () => {
    if (!interviewSession) return;
    interruptSpeech();
    stopMic();
    setSending(true);
    setAgentState("THINKING");
    try {
      const res = await fetch(`/api/interview/sessions/${interviewSession.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "complete" }),
      });
      const json = await res.json();
      if (res.ok && json.session) {
        setInterviewSession(json.session);
        await speakResponse(
          "Your interview session is complete. I've prepared your performance report on the right panel.",
          "SUCCESS"
        );
        await reloadWorkspace();
      }
    } finally {
      setSending(false);
    }
  };

  const handleClearConversation = async () => {
    interruptSpeech();
    await fetch("/api/agent", { method: "DELETE" });
    setMessages([]);
    toast.success("Conversation history cleared");
  };

  const handleVisualPrefChange = async (next: {
    avatar_quality?: AvatarQualityMode;
    prefer_2d_fallback?: boolean;
  }) => {
    if (next.avatar_quality) setQuality(next.avatar_quality);
    if (typeof next.prefer_2d_fallback === "boolean") setPrefer2d(next.prefer_2d_fallback);
    await fetch("/api/agent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "save_visual_prefs", ...next }),
    }).catch(() => undefined);
  };

  if (loading || !snapshot) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="h-9 w-9 animate-spin rounded-full border-2 border-sky-400 border-t-transparent" />
      </div>
    );
  }

  const interviewHistory = (interviewSession?.conversation_history || []) as ConversationTurn[];
  const interviewReport = (interviewSession?.report_summary || {}) as Record<string, unknown>;
  const languageFilteredVoices = voices.filter((v) =>
    v.lang.toLowerCase().startsWith(langSpec.code.toLowerCase())
  );
  const voiceOptions = languageFilteredVoices.length > 0 ? languageFilteredVoices : voices;

  return (
    <div
      className={`${
        isFullscreen
          ? "fixed inset-0 z-50 flex flex-col overflow-y-auto bg-[#040814] p-3 sm:p-5"
          : "relative rounded-3xl border border-slate-800 bg-[#050A18] p-3 sm:p-5"
      } text-slate-100 shadow-2xl space-y-4`}
    >
      {/* TOP FUTURISTIC GLASS HUD */}
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800/90 bg-slate-900/75 px-4 py-2.5 backdrop-blur-xl">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500/25 via-violet-500/25 to-emerald-500/25 border border-sky-400/30">
            <Sparkles className="h-5 w-5 text-sky-400" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-bold tracking-tight">
              BENZWELL 3D AI Career Agent
            </h2>
            <p className="text-[11px] text-slate-400">
              {companionName} · Real-Time 3D Voice Companion & Interview Simulator
            </p>
          </div>
        </div>

        {/* Center Mode Switcher */}
        <div className="flex items-center rounded-xl border border-slate-800 bg-slate-950 p-1 text-xs">
          <button
            onClick={() => setMode("assistant")}
            className={`rounded-lg px-3 py-1.5 font-medium transition ${
              mode === "assistant"
                ? "bg-sky-500 text-slate-950 font-semibold"
                : "text-slate-400 hover:text-white"
            }`}
          >
            Career Assistant
          </button>
          <button
            onClick={() => setMode("interview")}
            className={`rounded-lg px-3 py-1.5 font-medium transition ${
              mode === "interview"
                ? "bg-emerald-500 text-slate-950 font-semibold"
                : "text-slate-400 hover:text-white"
            }`}
          >
            3D Interview Coach
          </button>
        </div>

        {/* Visual, Language, Voice & Fullscreen Controls */}
        <div className="flex items-center gap-2 flex-wrap text-xs">
          <Select
            className="h-8 w-24 bg-slate-950 border-slate-800 text-xs text-slate-200"
            value={coachGender}
            onChange={(e) => setCoachGender(e.target.value as CoachGender)}
            title="Companion Style"
          >
            <option value="female">Female 3D</option>
            <option value="male">Male 3D</option>
          </Select>

          <Select
            className="h-8 w-28 bg-slate-950 border-slate-800 text-xs text-slate-200"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            title="Spoken Language"
          >
            {INTERVIEW_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </Select>

          {voiceOptions.length > 0 && (
            <Select
              className="hidden md:block h-8 w-36 bg-slate-950 border-slate-800 text-xs text-slate-200"
              value={selectedVoiceName}
              onChange={(e) => setSelectedVoiceName(e.target.value)}
              title="Voice Selection"
            >
              <option value="">Auto Voice Match</option>
              {voiceOptions.slice(0, 12).map((v) => (
                <option key={v.name} value={v.name}>
                  {v.name.slice(0, 28)}
                </option>
              ))}
            </Select>
          )}

          <Select
            className="h-8 w-28 bg-slate-950 border-slate-800 text-xs text-slate-200"
            value={prefer2d ? "2d" : quality}
            onChange={(e) => {
              const val = e.target.value;
              if (val === "2d") {
                handleVisualPrefChange({ prefer_2d_fallback: true });
              } else {
                handleVisualPrefChange({
                  prefer_2d_fallback: false,
                  avatar_quality: val as AvatarQualityMode,
                });
              }
            }}
            title="3D Graphics Performance Mode"
          >
            <option value="high">3D High</option>
            <option value="balanced">3D Balanced</option>
            <option value="performance">3D Eco/Perf</option>
            <option value="2d">2D Safe Mode</option>
          </Select>

          <Button
            size="sm"
            variant="ghost"
            onClick={() => setIsFullscreen((v) => !v)}
            title="Full-Screen Immersive Mode"
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </Button>
        </div>
      </header>

      {/* Mobile View Switcher */}
      <div className="flex lg:hidden items-center gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1 text-xs">
        {[
          ["stage", "3D Companion"],
          ["data", "Career Data"],
          ["chat", mode === "interview" ? "Interview Feed" : "AI Conversation"],
        ].map(([id, label]) => (
          <button
            key={id}
            onClick={() => setMobilePane(id as "stage" | "data" | "chat")}
            className={`flex-1 rounded-lg py-1.5 font-medium ${
              mobilePane === id ? "bg-sky-500 text-slate-950 font-semibold" : "text-slate-400"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* MAIN 3-COLUMN COCKPIT (LEFT DATA | CENTER 3D AVATAR | RIGHT CONVERSATION/INTERVIEW) */}
      <div className="grid gap-4 lg:grid-cols-12 items-start">
        {/* LEFT PANEL: Live Supabase Career Data */}
        <aside
          className={`${
            mobilePane === "data" ? "block" : "hidden lg:block"
          } lg:col-span-3 rounded-2xl border border-slate-800/90 bg-slate-900/65 p-3.5 backdrop-blur-xl space-y-3`}
        >
          <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-slate-800 text-[11px]">
            {(
              [
                ["overview", "Overview", LayoutGrid],
                ["matches", "Matches", Briefcase],
                ["apps", "Apps", CheckCircle2],
                ["resume", "Resume", FileText],
                ["recruiters", "Hiring", Users],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                onClick={() => setLeftTab(id)}
                className={`flex items-center gap-1 rounded-lg px-2 py-1 whitespace-nowrap ${
                  leftTab === id
                    ? "bg-sky-500/20 text-sky-300 font-semibold"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <Icon className="h-3 w-3" /> {label}
              </button>
            ))}
          </div>

          {leftTab === "overview" && (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-2.5">
                  <p className="text-slate-400 text-[10px]">Matched Jobs</p>
                  <p className="text-lg font-bold text-sky-400">{snapshot.totalMatchedJobs}</p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-2.5">
                  <p className="text-slate-400 text-[10px]">80%+ Fit</p>
                  <p className="text-lg font-bold text-emerald-400">{snapshot.highMatchJobsCount}</p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-2.5">
                  <p className="text-slate-400 text-[10px]">Applied</p>
                  <p className="text-lg font-bold">{snapshot.applicationStats.applied}</p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-2.5">
                  <p className="text-slate-400 text-[10px]">Interview Avg</p>
                  <p className="text-lg font-bold text-violet-400">
                    {snapshot.interviewStats.averageScore}/100
                  </p>
                </div>
              </div>

              <Button
                size="sm"
                className="w-full"
                onClick={handleScanJobs}
                loading={scanningJobs}
              >
                <RefreshCw className="h-3.5 w-3.5" /> Scan Real Jobs Now
              </Button>

              {snapshot.missingSkillsSummary.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <p className="text-[11px] font-semibold text-slate-300">Top Missing Skills</p>
                  <div className="flex flex-wrap gap-1">
                    {snapshot.missingSkillsSummary.slice(0, 5).map((ms) => (
                      <Badge key={ms.skill} variant="amber">
                        {ms.skill} ({ms.frequency})
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {leftTab === "matches" && (
            <div className="space-y-2 max-h-[430px] overflow-y-auto text-xs">
              {snapshot.topMatches.length === 0 ? (
                <p className="text-slate-400">No job matches yet. Run Scan Real Jobs Now.</p>
              ) : (
                snapshot.topMatches.map((m) => (
                  <div
                    key={m.jobId}
                    className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5 space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-slate-100">{m.title}</p>
                        <p className="text-slate-400">{m.company}</p>
                      </div>
                      <Badge variant={m.matchScore >= 80 ? "emerald" : "blue"}>
                        {m.matchScore}%
                      </Badge>
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <button
                        onClick={() =>
                          handleStart3DInterview({
                            title: m.title,
                            company: m.company,
                            jobId: m.jobId,
                          })
                        }
                        className="text-[11px] text-emerald-400 hover:underline"
                      >
                        Practice Interview
                      </button>
                      <span className="text-slate-600">·</span>
                      <button
                        onClick={() =>
                          handleSendCareerQuery(`Explain why ${m.title} at ${m.company} matches my profile`)
                        }
                        className="text-[11px] text-sky-400 hover:underline"
                      >
                        Explain Match
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {leftTab === "apps" && (
            <div className="space-y-2 max-h-[430px] overflow-y-auto text-xs">
              <p className="text-slate-400">
                Total: {snapshot.applicationStats.total} · Applied: {snapshot.applicationStats.applied} · Pending Review:{" "}
                {snapshot.applicationStats.awaitingApproval}
              </p>
              {snapshot.recentApplications.map((a, i) => (
                <div key={i} className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5">
                  <div className="flex justify-between gap-2">
                    <span className="font-medium truncate">{a.title}</span>
                    <Badge variant="slate">{a.status}</Badge>
                  </div>
                  <p className="text-slate-400">{a.company}</p>
                </div>
              ))}
              {onNavigateTab && (
                <Button size="sm" variant="secondary" className="w-full" onClick={() => onNavigateTab("applications")}>
                  Open Full Applications Tracker
                </Button>
              )}
            </div>
          )}

          {leftTab === "resume" && (
            <div className="space-y-3 text-xs">
              {snapshot.hasResume ? (
                <>
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5">
                    <p className="font-semibold text-emerald-300">{snapshot.resumeFileName}</p>
                    <p className="text-slate-400 mt-0.5">
                      {snapshot.resumeSkills.length} skills · {snapshot.resumeExperienceCount} role(s)
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {snapshot.resumeSkills.slice(0, 12).map((s) => (
                      <Badge key={s} variant="slate">{s}</Badge>
                    ))}
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="w-full"
                    onClick={() => handleSendCareerQuery("Improve my resume for this job")}
                  >
                    Ask 3D Agent for Alignment Tips
                  </Button>
                </>
              ) : (
                <p className="text-slate-400">Upload your PDF/DOCX resume in Resume Studio first.</p>
              )}
              {onNavigateTab && (
                <Button size="sm" variant="ghost" className="w-full" onClick={() => onNavigateTab("resume")}>
                  Open Resume Studio
                </Button>
              )}
            </div>
          )}

          {leftTab === "recruiters" && (
            <div className="space-y-2.5 max-h-[430px] overflow-y-auto text-xs">
              <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5 text-[11px] text-slate-400 flex gap-1.5">
                <Info className="h-3.5 w-3.5 text-sky-400 shrink-0 mt-0.5" />
                Shows active companies from your real job feed. Recruiter emails are never fabricated.
              </div>
              {snapshot.hiringCompanies.map((c) => (
                <div
                  key={c.company}
                  className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5 flex items-center justify-between gap-2"
                >
                  <div>
                    <p className="font-semibold flex items-center gap-1">
                      <Building2 className="h-3.5 w-3.5 text-sky-400" /> {c.company}
                    </p>
                    <p className="text-slate-400">
                      {c.openRoles} role(s) · Top fit {c.topScore}%
                    </p>
                  </div>
                  {c.website && (
                    <a
                      href={c.website}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sky-400 hover:text-sky-300"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}
        </aside>

        {/* CENTER PANEL: Interactive 3D Avatar + Live Captions */}
        <section
          className={`${
            mobilePane === "stage" ? "block" : "hidden lg:block"
          } lg:col-span-5 space-y-3`}
        >
          <CareerAvatarStage
            agentState={agentState}
            gender={coachGender}
            coachName={companionName}
            roleTitle={
              mode === "interview"
                ? `${interviewType} 3D Interviewer`
                : "3D AI Career Companion"
            }
            mouthOpenness={mouthOpenness}
            mouthWide={mouthWide}
            userMicLevel={userMicLevel}
            quality={quality}
            prefer2d={prefer2d}
            modelUrl={modelUrl}
            heightClassName={isFullscreen ? "h-[430px] sm:h-[500px]" : "h-[360px] sm:h-[430px]"}
          />

          {/* Glassmorphism Live Speech Caption Bar */}
          <div className="rounded-2xl border border-slate-800/90 bg-slate-900/75 p-3.5 backdrop-blur-xl space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Live Companion Caption</span>
              <span className="font-mono">{agentState}</span>
            </div>
            <p className="text-xs sm:text-sm text-slate-100 leading-relaxed">{lastSpokenText}</p>
            {statusError && (
              <p className="text-xs text-amber-400 pt-1">{statusError}</p>
            )}
          </div>
        </section>

        {/* RIGHT PANEL: AI Conversation / 3D Interview Coach Controls & Report */}
        <aside
          className={`${
            mobilePane === "chat" ? "block" : "hidden lg:block"
          } lg:col-span-4 rounded-2xl border border-slate-800/90 bg-slate-900/65 p-3.5 backdrop-blur-xl flex flex-col gap-3`}
        >
          {mode === "assistant" ? (
            <>
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <span className="text-xs font-semibold text-slate-200">
                  Career Companion Conversation
                </span>
                <button
                  onClick={handleClearConversation}
                  className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-rose-400"
                >
                  <Trash2 className="h-3 w-3" /> Clear
                </button>
              </div>

              <div className="space-y-2 max-h-[290px] overflow-y-auto text-xs pr-1">
                {messages.length === 0 ? (
                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-slate-400">
                    Ask me anything about your matching jobs, missing skills, resume alignment, application statuses, or hiring companies.
                  </div>
                ) : (
                  messages.map((m) => (
                    <div
                      key={m.id}
                      className={`rounded-xl p-2.5 space-y-1 ${
                        m.role === "assistant"
                          ? "bg-slate-950/85 border border-slate-800"
                          : "bg-sky-500/15 border border-sky-500/30 ml-4"
                      }`}
                    >
                      <div className="flex justify-between text-[10px] text-slate-400">
                        <span>{m.role === "assistant" ? companionName : "You"}</span>
                        {m.intent && <span>{m.intent}</span>}
                      </div>
                      <p className="text-slate-100 leading-relaxed">{m.text}</p>
                      {m.recommendedAction && onNavigateTab && (
                        <button
                          onClick={() => {
                            if (m.recommendedAction === "open_jobs") onNavigateTab("jobs");
                            if (m.recommendedAction === "open_applications") onNavigateTab("applications");
                            if (m.recommendedAction === "open_resume") onNavigateTab("resume");
                            if (m.recommendedAction === "open_interview") setMode("interview");
                          }}
                          className="text-[11px] text-sky-400 hover:underline"
                        >
                          Open Recommended Section →
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-1.5 border-t border-slate-800 pt-2">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Quick Career Prompts
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {CAREER_QUICK_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      onClick={() => handleSendCareerQuery(prompt)}
                      disabled={sending}
                      className="rounded-lg border border-slate-800 bg-slate-950/80 px-2 py-1 text-[11px] text-slate-300 hover:border-sky-500/50 hover:text-white transition"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            /* 3D INTERVIEW COACH RIGHT PANEL */
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <span className="font-semibold flex items-center gap-1.5 text-emerald-400">
                  <GraduationCap className="h-4 w-4" /> 3D AI Interview Coach
                </span>
                {interviewSession && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      interruptSpeech();
                      setInterviewSession(null);
                    }}
                  >
                    New Setup
                  </Button>
                )}
              </div>

              {!interviewSession ? (
                <div className="space-y-2.5">
                  <div>
                    <label className="text-[11px] text-slate-400">Target Job Title *</label>
                    <Input
                      className="h-9 bg-slate-950 border-slate-800 text-xs"
                      value={interviewRole}
                      onChange={(e) => setInterviewRole(e.target.value)}
                      placeholder="e.g. Full-Stack Engineer"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[11px] text-slate-400">Industry</label>
                      <Input
                        className="h-9 bg-slate-950 border-slate-800 text-xs"
                        value={interviewIndustry}
                        onChange={(e) => setInterviewIndustry(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-400">Company (Optional)</label>
                      <Input
                        className="h-9 bg-slate-950 border-slate-800 text-xs"
                        value={interviewCompany}
                        onChange={(e) => setInterviewCompany(e.target.value)}
                        placeholder="Optional"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="text-[11px] text-slate-400">Type</label>
                      <Select
                        className="h-9 bg-slate-950 border-slate-800 text-xs"
                        value={interviewType}
                        onChange={(e) => setInterviewType(e.target.value as SetupInterviewType)}
                      >
                        <option value="Technical">Technical</option>
                        <option value="HR">HR</option>
                        <option value="Behavioral">Behavioral</option>
                        <option value="Managerial">Managerial</option>
                        <option value="General">General</option>
                      </Select>
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-400">Level</label>
                      <Select
                        className="h-9 bg-slate-950 border-slate-800 text-xs"
                        value={interviewExp}
                        onChange={(e) => setInterviewExp(e.target.value as ExperienceLevel)}
                      >
                        <option value="Fresher">Fresher</option>
                        <option value="Entry-Level">Entry-Level</option>
                        <option value="Intermediate">Intermediate</option>
                        <option value="Experienced">Experienced</option>
                      </Select>
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-400">Difficulty</label>
                      <Select
                        className="h-9 bg-slate-950 border-slate-800 text-xs"
                        value={interviewDiff}
                        onChange={(e) => setInterviewDiff(e.target.value as SetupDifficulty)}
                      >
                        <option value="Easy">Easy</option>
                        <option value="Medium">Medium</option>
                        <option value="Hard">Hard</option>
                      </Select>
                    </div>
                  </div>
                  <Button
                    className="w-full"
                    onClick={() => handleStart3DInterview()}
                    loading={sending}
                  >
                    <Play className="h-3.5 w-3.5" /> Start 3D Mock Interview
                  </Button>
                </div>
              ) : interviewSession.status === "completed" ? (
                <div className="space-y-3 max-h-[370px] overflow-y-auto pr-1">
                  <div className="flex items-center justify-between">
                    <Badge variant="emerald">
                      Score: {interviewSession.overall_score ?? 0}/100
                    </Badge>
                    <a
                      href={`/api/interview/sessions/${interviewSession.id}/report-pdf`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-sky-400 hover:underline"
                    >
                      <Download className="h-3.5 w-3.5" /> PDF Report
                    </a>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-lg border border-slate-800 p-2">
                      Relevance: <strong>{Number(interviewReport.relevance_score ?? 0)}/100</strong>
                    </div>
                    <div className="rounded-lg border border-slate-800 p-2">
                      Technical: <strong>{interviewSession.technical_score ?? 0}/100</strong>
                    </div>
                    <div className="rounded-lg border border-slate-800 p-2">
                      Communication: <strong>{interviewSession.communication_score ?? 0}/100</strong>
                    </div>
                    <div className="rounded-lg border border-slate-800 p-2">
                      Clarity: <strong>{Number(interviewReport.confidence_clarity_score ?? 0)}/100</strong>
                    </div>
                  </div>
                  <p className="text-[10px] text-slate-400">
                    Clarity/communication scores reflect structural transcript responsiveness and never claim to measure human personality from voice alone.
                  </p>
                  {Array.isArray(interviewReport.weaknesses) && interviewReport.weaknesses.length > 0 && (
                    <div>
                      <p className="font-semibold text-amber-400">Areas to Improve</p>
                      <ul className="list-disc pl-4 text-slate-300 mt-1">
                        {(interviewReport.weaknesses as string[]).map((w, i) => (
                          <li key={i}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {Array.isArray(interviewReport.suggested_better_answers) &&
                    interviewReport.suggested_better_answers.length > 0 && (
                      <div>
                        <p className="font-semibold text-sky-400">Suggested Stronger Answers</p>
                        {(interviewReport.suggested_better_answers as Array<{ question: string; suggestedAnswer: string }>)
                          .slice(0, 3)
                          .map((item, idx) => (
                            <div key={idx} className="mt-1 rounded-lg border border-slate-800 p-2">
                              <p className="font-medium text-slate-200">{item.question}</p>
                              <p className="text-slate-400 mt-0.5">{item.suggestedAnswer}</p>
                            </div>
                          ))}
                      </div>
                    )}
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>
                      Q{interviewSession.current_question_number || 0}/{interviewSession.question_count} ·{" "}
                      {interviewSession.interview_stage}
                    </span>
                    <Button size="sm" variant="danger" onClick={handleEnd3DInterview} disabled={sending}>
                      Finish & Report
                    </Button>
                  </div>
                  <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
                    {interviewHistory.map((turn) => (
                      <div
                        key={turn.id}
                        className={`rounded-xl p-2.5 ${
                          turn.role === "coach"
                            ? "bg-slate-950/85 border border-slate-800"
                            : "bg-emerald-950/40 border border-emerald-800/40 ml-4"
                        }`}
                      >
                        <div className="flex justify-between text-[10px] text-slate-400 mb-0.5">
                          <span>{turn.role === "coach" ? companionName : "You"}</span>
                          {typeof turn.rubricScore === "number" && (
                            <Badge variant="emerald">{turn.rubricScore}/100</Badge>
                          )}
                        </div>
                        <p className="text-slate-100">{turn.text}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </aside>
      </div>

      {/* BOTTOM VOICE & TEXT INTERACTION DOCK */}
      <footer className="rounded-2xl border border-slate-800/90 bg-slate-900/80 p-3 backdrop-blur-xl">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="flex items-center gap-2">
            {!micActive ? (
              <Button
                size="sm"
                onClick={startMicCapture}
                disabled={sending || paused}
              >
                <Mic className="h-4 w-4" /> Speak
              </Button>
            ) : (
              <Button size="sm" variant="danger" onClick={stopMic}>
                <MicOff className="h-4 w-4" /> Stop Mic
              </Button>
            )}

            {agentState === "SPEAKING" ? (
              <Button size="sm" variant="secondary" onClick={interruptSpeech}>
                <Square className="h-3.5 w-3.5" /> Interrupt
              </Button>
            ) : (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => speakResponse(lastSpokenText, "IDLE")}
                title="Replay Last Response"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </Button>
            )}

            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                if (paused) {
                  setPaused(false);
                  setAgentState("IDLE");
                } else {
                  setPaused(true);
                  interruptSpeech();
                  stopMic();
                  setAgentState("PAUSED");
                }
              }}
              title={paused ? "Resume Companion" : "Pause Companion"}
            >
              {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            </Button>

            {paused && <VolumeX className="h-3.5 w-3.5 text-amber-400" />}
          </div>

          <div className="flex-1 flex items-center gap-2">
            <Input
              className="bg-slate-950 border-slate-800 text-slate-100 text-xs sm:text-sm"
              value={interimText ? `${inputText} ${interimText}`.trim() : inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  if (mode === "interview" && interviewSession && interviewSession.status !== "completed") {
                    handleSubmitInterviewAnswer();
                  } else {
                    handleSendCareerQuery();
                  }
                }
              }}
              placeholder={
                mode === "interview" && interviewSession
                  ? "Speak or type your interview answer..."
                  : "Ask your 3D AI Career Agent anything (matches, skills, resume, reports)..."
              }
            />
            <Button
              size="sm"
              loading={sending}
              disabled={sending}
              onClick={() => {
                if (mode === "interview" && interviewSession && interviewSession.status !== "completed") {
                  handleSubmitInterviewAnswer();
                } else {
                  handleSendCareerQuery();
                }
              }}
            >
              <Send className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </footer>
    </div>
  );
}
