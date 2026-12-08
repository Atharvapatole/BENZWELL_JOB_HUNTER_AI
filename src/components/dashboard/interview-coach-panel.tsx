"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Bookmark,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  GraduationCap,
  History,
  Info,
  Languages,
  Mic,
  MicOff,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Save,
  Settings,
  Sparkles,
  Square,
  Trash2,
  TrendingUp,
  Volume2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Select, Switch, Textarea } from "@/components/ui/primitives";
import { HumanAvatarStage } from "@/components/3d/human-avatar-stage";
import { LiveInterviewRoom } from "@/components/dashboard/live-interview-room";
import {
  INTERVIEW_LANGUAGES,
  getLanguageSpec,
} from "@/lib/interview/languages";
import { SpeechVisemeController } from "@/lib/interview/speech-driver";
import type {
  CoachGender,
  ExperienceLevel,
  InterviewAnswerRecord,
  InterviewDifficulty,
  InterviewEvaluationRecord,
  InterviewPreparationRecord,
  InterviewProgressRecord,
  InterviewQuestionCategory,
  InterviewQuestionRecord,
  InterviewReminderRecord,
  InterviewScheduleRecord,
  InterviewSessionRecord,
  InterviewSettingsRecord,
  InterviewType,
  SetupDifficulty,
  SetupInterviewType,
  SuperadminInterviewConfig,
} from "@/types/database";

type CoachSubTab =
  | "overview"
  | "preparations"
  | "studio"
  | "library"
  | "calendar"
  | "history"
  | "settings";

interface MatchedJobOption {
  job_id: string;
  match_score: number;
  job?: {
    id: string;
    title: string;
    company: string;
    location?: string | null;
    company_website?: string | null;
    requirements?: string[] | null;
  } | null;
}

interface PrepWithQuestions extends InterviewPreparationRecord {
  questions?: InterviewQuestionRecord[];
}

interface InterviewOverviewResponse {
  adminConfig: SuperadminInterviewConfig;
  settings: InterviewSettingsRecord;
  progress: InterviewProgressRecord;
  preparations: PrepWithQuestions[];
  sessions: InterviewSessionRecord[];
  schedules: InterviewScheduleRecord[];
  reminders: InterviewReminderRecord[];
  savedQuestions: InterviewQuestionRecord[];
  matchedJobs: MatchedJobOption[];
  resumeSummary: {
    id: string;
    file_name: string;
    skillsCount: number;
    experienceCount: number;
    projectsCount: number;
    topSkills: string[];
    targetRoles: string[];
  } | null;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence?: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const CATEGORIES: Array<{ value: "all" | InterviewQuestionCategory; label: string }> = [
  { value: "all", label: "All Categories" },
  { value: "technical", label: "Technical" },
  { value: "behavioral", label: "Behavioral" },
  { value: "situational", label: "Situational" },
  { value: "hr", label: "HR" },
  { value: "company", label: "Company" },
  { value: "role", label: "Role-Specific" },
  { value: "experience", label: "Experience" },
  { value: "problem_solving", label: "Problem Solving" },
  { value: "communication", label: "Communication" },
  { value: "leadership", label: "Leadership" },
];

const TIMEZONE_OPTIONS = [
  "Asia/Kolkata",
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Singapore",
  "Australia/Sydney",
];

function scoreVariant(score: number): "emerald" | "amber" | "rose" {
  if (score >= 78) return "emerald";
  if (score >= 58) return "amber";
  return "rose";
}

function scheduleStatusVariant(
  status: InterviewScheduleRecord["status"]
): "blue" | "emerald" | "amber" | "rose" {
  if (status === "Completed") return "emerald";
  if (status === "Rescheduled") return "amber";
  if (status === "Cancelled") return "rose";
  return "blue";
}

function formatSeconds(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function InterviewCoachPanel() {
  const [subTab, setSubTab] = useState<CoachSubTab>("overview");
  const [loading, setLoading] = useState(true);
  const [payload, setPayload] = useState<InterviewOverviewResponse | null>(null);

  // Prep kit generation state
  const [prepJobId, setPrepJobId] = useState("");
  const [prepCompany, setPrepCompany] = useState("");
  const [prepTitle, setPrepTitle] = useState("");
  const [prepWebsite, setPrepWebsite] = useState("");
  const [prepDesc, setPrepDesc] = useState("");
  const [prepDifficulty, setPrepDifficulty] = useState<InterviewDifficulty>("Intermediate");
  const [prepCount, setPrepCount] = useState(10);
  const [creatingPrep, setCreatingPrep] = useState(false);
  const [selectedPrepId, setSelectedPrepId] = useState<string>("");
  const [prepCategoryFilter, setPrepCategoryFilter] = useState<string>("all");

  // Live Pre-Interview Setup state
  const [liveSession, setLiveSession] = useState<InterviewSessionRecord | null>(null);
  const [coachGender, setCoachGender] = useState<CoachGender>("female");
  const [interviewLanguage, setInterviewLanguage] = useState<string>("en");
  const [customLangBcp, setCustomLangBcp] = useState<string>("");
  const [setupType, setSetupType] = useState<SetupInterviewType>("General");
  const [customTopic, setCustomTopic] = useState<string>("");
  const [expLevel, setExpLevel] = useState<ExperienceLevel>("Intermediate");
  const [setupDifficulty, setSetupDifficulty] = useState<SetupDifficulty>("Medium");
  const [setupDuration, setSetupDuration] = useState<number>(15);
  const [showClassicDrill, setShowClassicDrill] = useState(false);
  const [previewSpeakingGender, setPreviewSpeakingGender] = useState<CoachGender | null>(null);
  const [previewMouthLevel, setPreviewMouthLevel] = useState(0);
  const [previewMouthWide, setPreviewMouthWide] = useState(0);
  const previewCtrlRef = useRef<SpeechVisemeController | null>(null);

  // Mock Interview Studio state
  const [mockPrepId, setMockPrepId] = useState<string>("");
  const [mockCompany, setMockCompany] = useState("");
  const [mockTitle, setMockTitle] = useState("");
  const [mockType, setMockType] = useState<InterviewType>("mixed");
  const [mockDifficulty, setMockDifficulty] = useState<InterviewDifficulty>("Intermediate");
  const [mockMode, setMockMode] = useState<"text" | "voice">("voice");
  const [mockCount, setMockCount] = useState(6);
  const [mockDuration, setMockDuration] = useState(25);
  const [startingSession, setStartingSession] = useState(false);

  // Active session runner state
  const [activeSession, setActiveSession] = useState<InterviewSessionRecord | null>(null);
  const [sessionQuestions, setSessionQuestions] = useState<InterviewQuestionRecord[]>([]);
  const [sessionAnswers, setSessionAnswers] = useState<Record<string, InterviewAnswerRecord>>({});
  const [sessionEvals, setSessionEvals] = useState<Record<string, InterviewEvaluationRecord>>({});
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answerDraft, setAnswerDraft] = useState("");
  const [submittingAnswer, setSubmittingAnswer] = useState(false);
  const [savingImproved, setSavingImproved] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  // Voice capture state
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [transcriptConfidence, setTranscriptConfidence] = useState<number | null>(null);
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);

  // Library filter
  const [libraryQuery, setLibraryQuery] = useState("");
  const [libraryCategory, setLibraryCategory] = useState("all");

  // Calendar form state
  const [schedCompany, setSchedCompany] = useState("");
  const [schedTitle, setSchedTitle] = useState("");
  const [schedDate, setSchedDate] = useState(() => new Date(Date.now() + 86400_000).toISOString().slice(0, 10));
  const [schedTime, setSchedTime] = useState("10:00");
  const [schedTz, setSchedTz] = useState("Asia/Kolkata");
  const [schedType, setSchedType] = useState("Technical Round");
  const [schedLink, setSchedLink] = useState("");
  const [schedNotes, setSchedNotes] = useState("");
  const [schedOffsets, setSchedOffsets] = useState<number[]>([1440, 180, 30]);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [rescheduleTarget, setRescheduleTarget] = useState<InterviewScheduleRecord | null>(null);
  const [reschedDate, setReschedDate] = useState("");
  const [reschedTime, setReschedTime] = useState("");

  // Settings / cleanup confirmation
  const [savingSettings, setSavingSettings] = useState(false);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);

  const loadCoachData = useCallback(async () => {
    try {
      const res = await fetch("/api/interview");
      if (res.ok) {
        const data = (await res.json()) as InterviewOverviewResponse;
        setPayload(data);
        setSelectedPrepId((prev) => prev || data.preparations[0]?.id || "");
        setPrepDifficulty(data.settings.preferred_difficulty || "Intermediate");
        setPrepCount(data.settings.default_question_count || 10);
        setMockDifficulty(data.settings.preferred_difficulty || "Intermediate");
        setMockDuration(data.settings.preferred_duration_minutes || 25);
        setMockTitle((prev) => prev || data.resumeSummary?.targetRoles?.[0] || data.matchedJobs?.[0]?.job?.title || "");
        setSetupDuration(data.adminConfig?.default_duration_minutes || 15);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const w = window as unknown as {
      SpeechRecognition?: unknown;
      webkitSpeechRecognition?: unknown;
    };
    const supported = Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
    fetch("/api/interview")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: InterviewOverviewResponse | null) => {
        if (!active) return;
        setVoiceSupported(supported);
        if (data) {
          setPayload(data);
          setSelectedPrepId((prev) => prev || data.preparations[0]?.id || "");
          setPrepDifficulty(data.settings.preferred_difficulty || "Intermediate");
          setPrepCount(data.settings.default_question_count || 10);
          setMockDifficulty(data.settings.preferred_difficulty || "Intermediate");
          setMockDuration(data.settings.preferred_duration_minutes || 25);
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

  // Session timer
  useEffect(() => {
    if (!activeSession || activeSession.status !== "active") return;
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeSession]);

  const stopVoiceCapture = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    recognitionRef.current = null;
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
      }
    } catch {
      // ignore
    }
    mediaRecorderRef.current = null;
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    setIsRecording(false);
  }, []);

  const startVoiceCapture = useCallback(async () => {
    setVoiceError(null);
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const RecognitionCtor = w.SpeechRecognition || w.webkitSpeechRecognition;

    if (!RecognitionCtor) {
      setVoiceError("Browser speech recognition is unavailable here. Use Text Mode cleanly.");
      return;
    }

    try {
      if (navigator.mediaDevices?.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;
        if (typeof MediaRecorder !== "undefined") {
          const recorder = new MediaRecorder(stream);
          mediaRecorderRef.current = recorder;
          recorder.start();
        }
      }
    } catch {
      setVoiceError("Microphone permission denied. Please enable mic access or switch to Text Mode.");
      return;
    }

    const recognition = new RecognitionCtor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = "en-US";
    recognitionRef.current = recognition;

    const startedAt = Date.now();
    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      let finalChunk = "";
      let bestConf = 0;
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        const alt = res[0];
        if (!alt) continue;
        if (res.isFinal) {
          finalChunk += `${alt.transcript} `;
          if (typeof alt.confidence === "number" && alt.confidence > bestConf) {
            bestConf = alt.confidence;
          }
        }
      }
      if (finalChunk.trim()) {
        setAnswerDraft((prev) => `${prev ? `${prev.trim()} ` : ""}${finalChunk.trim()}`);
        if (bestConf > 0) setTranscriptConfidence(Number(bestConf.toFixed(2)));
        setVoiceSeconds(Math.round((Date.now() - startedAt) / 1000));
      }
    };

    recognition.onerror = (ev) => {
      setVoiceError(`Voice capture issue (${ev.error || "mic error"}). Text fallback stays editable below.`);
      stopVoiceCapture();
    };

    recognition.onend = () => {
      setIsRecording(false);
    };

    try {
      recognition.start();
      setIsRecording(true);
    } catch {
      setVoiceError("Could not initialize speech recognition; edit or type your response below.");
      stopVoiceCapture();
    }
  }, [stopVoiceCapture]);

  const activePrep = useMemo(
    () => payload?.preparations.find((p) => p.id === selectedPrepId) || payload?.preparations[0] || null,
    [payload, selectedPrepId]
  );

  const filteredPrepQuestions = useMemo(() => {
    const qs = activePrep?.questions || [];
    if (prepCategoryFilter === "all") return qs;
    return qs.filter((q) => q.category === prepCategoryFilter);
  }, [activePrep, prepCategoryFilter]);

  const filteredLibraryQuestions = useMemo(() => {
    const all = payload?.savedQuestions || [];
    return all.filter((q) => {
      if (libraryCategory !== "all" && q.category !== libraryCategory) return false;
      if (libraryQuery.trim()) {
        const needle = libraryQuery.toLowerCase();
        return (
          q.question_text.toLowerCase().includes(needle) ||
          q.skill_evaluated.toLowerCase().includes(needle)
        );
      }
      return true;
    });
  }, [payload, libraryCategory, libraryQuery]);

  async function handleCreatePrep(forceRegenerate = false) {
    setCreatingPrep(true);
    try {
      const res = await fetch("/api/interview/preparations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobId: prepJobId || null,
          companyName: prepCompany.trim() || undefined,
          companyWebsite: prepWebsite.trim() || null,
          jobTitle: prepTitle.trim() || undefined,
          jobDescription: prepDesc.trim() || undefined,
          difficulty: prepDifficulty,
          questionCount: prepCount,
          forceRegenerate,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error || "Could not generate preparation kit");
        return;
      }
      toast.success(
        json.created
          ? `Prepared ${json.preparation.questions?.length || 0} personalized interview questions.`
          : "Loaded existing preparation kit for this job."
      );
      setSelectedPrepId(json.preparation.id);
      await loadCoachData();
    } finally {
      setCreatingPrep(false);
    }
  }

  async function handleDeletePrep(prepId: string) {
    const res = await fetch(`/api/interview/preparations/${prepId}`, { method: "DELETE" });
    if (res.ok) {
      toast.success("Preparation kit deleted");
      if (selectedPrepId === prepId) setSelectedPrepId("");
      await loadCoachData();
    } else {
      toast.error("Failed deleting preparation kit");
    }
  }

  async function handleToggleBookmark(q: InterviewQuestionRecord) {
    const res = await fetch("/api/interview/questions/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        questionId: q.id,
        saved: !q.saved_for_practice,
      }),
    });
    if (res.ok) {
      toast.success(q.saved_for_practice ? "Removed from Practice Library" : "Saved to Practice Library");
      await loadCoachData();
    }
  }

  function handlePreviewVoice(gender: CoachGender) {
    const effectiveLang = customLangBcp.trim() || interviewLanguage;
    const spec = getLanguageSpec(effectiveLang);
    const coachName = gender === "female" ? spec.coachNameFemale : spec.coachNameMale;
    const sampleLine = spec.greetingTemplate({
      coachName,
      role: mockTitle.trim() || "Target Role",
      company: mockCompany.trim() || undefined,
    });

    if (!previewCtrlRef.current) {
      previewCtrlRef.current = new SpeechVisemeController((frame) => {
        setPreviewMouthLevel(frame.mouthOpenness);
        setPreviewMouthWide(frame.mouthWide);
      });
    }

    setCoachGender(gender);
    setPreviewSpeakingGender(gender);
    previewCtrlRef.current.speak({
      text: sampleLine,
      language: effectiveLang,
      coachGender: gender,
      rate: payload?.adminConfig?.voice_rate ?? 1.0,
      ttsProvider: payload?.adminConfig?.tts_provider,
      onComplete: () => {
        setPreviewSpeakingGender(null);
        setPreviewMouthLevel(0);
      },
      onFallbackNotice: (msg) => toast.info(msg),
    });
  }

  async function handleStartLiveInterview() {
    const roleToUse =
      mockTitle.trim() ||
      payload?.resumeSummary?.targetRoles?.[0] ||
      payload?.matchedJobs?.[0]?.job?.title ||
      "";
    if (!roleToUse) {
      toast.error("Enter your target Job Role or upload a resume first.");
      return;
    }
    const effectiveLang = customLangBcp.trim() || interviewLanguage;
    setStartingSession(true);
    stopVoiceCapture();
    try {
      const res = await fetch("/api/interview/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          liveMode: true,
          preparationId: mockPrepId || null,
          companyName: mockCompany.trim() || undefined,
          jobTitle: roleToUse,
          mode: payload?.adminConfig.voice_enabled ? "voice" : "text",
          durationMinutes: setupDuration,
          coachGender,
          language: effectiveLang,
          experienceLevel: expLevel,
          setupDifficulty,
          setupInterviewType: setupType,
          customTopic: setupType === "Custom" ? customTopic.trim() || null : null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.session) {
        toast.error(json.error || "Could not launch live AI coach session");
        return;
      }
      setLiveSession(json.session);
      await loadCoachData();
    } finally {
      setStartingSession(false);
    }
  }

  async function handleStartSession(customOpts?: {
    preparationId?: string;
    companyName?: string;
    jobTitle?: string;
    interviewType?: InterviewType;
    focusWeaknesses?: string[];
  }) {
    setStartingSession(true);
    stopVoiceCapture();
    try {
      const res = await fetch("/api/interview/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          preparationId: customOpts?.preparationId ?? (mockPrepId || null),
          companyName: customOpts?.companyName ?? (mockCompany.trim() || undefined),
          jobTitle: customOpts?.jobTitle ?? (mockTitle.trim() || undefined),
          interviewType: customOpts?.interviewType ?? mockType,
          difficulty: mockDifficulty,
          mode: mockMode,
          durationMinutes: mockDuration,
          questionCount: mockCount,
          focusWeaknesses: customOpts?.focusWeaknesses,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error || "Could not start mock interview session");
        return;
      }
      setActiveSession(json.session);
      setSessionQuestions(json.questions || []);
      setSessionAnswers({});
      setSessionEvals({});
      setCurrentIndex(0);
      setAnswerDraft("");
      setElapsedSeconds(0);
      setSubTab("studio");
      toast.success("Mock interview started!");
      await loadCoachData();
    } finally {
      setStartingSession(false);
    }
  }

  async function handleOpenExistingSession(sessionId: string) {
    const res = await fetch(`/api/interview/sessions/${sessionId}`);
    if (!res.ok) {
      toast.error("Could not load session");
      return;
    }
    const json = await res.json();
    if (Array.isArray(json.session?.conversation_history) && json.session.conversation_history.length > 0) {
      setLiveSession(json.session);
      return;
    }
    const ansMap: Record<string, InterviewAnswerRecord> = {};
    for (const a of (json.answers || []) as InterviewAnswerRecord[]) {
      ansMap[a.question_id] = a;
    }
    const evalMap: Record<string, InterviewEvaluationRecord> = {};
    for (const e of (json.evaluations || []) as InterviewEvaluationRecord[]) {
      evalMap[e.question_id] = e;
    }
    const qs = (json.questions || []) as InterviewQuestionRecord[];
    const idx = Math.min(Math.max(0, json.session.current_index || 0), Math.max(0, qs.length - 1));
    setActiveSession(json.session);
    setSessionQuestions(qs);
    setSessionAnswers(ansMap);
    setSessionEvals(evalMap);
    setCurrentIndex(idx);
    const currentQ = qs[idx];
    setAnswerDraft(currentQ ? ansMap[currentQ.id]?.answer_text || "" : "");
    setSubTab("studio");
  }

  async function handleSubmitAnswer() {
    if (!activeSession || !sessionQuestions[currentIndex]) return;
    if (!answerDraft.trim()) {
      toast.error("Enter or speak an answer before submitting.");
      return;
    }
    stopVoiceCapture();
    setSubmittingAnswer(true);
    try {
      const q = sessionQuestions[currentIndex];
      const res = await fetch(`/api/interview/sessions/${activeSession.id}/answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          questionId: q.id,
          answerText: answerDraft.trim(),
          answerMode: activeSession.mode,
          transcriptConfidence,
          audioDurationSeconds: voiceSeconds || null,
          retainAudioConsent: Boolean(payload?.settings.retain_audio_consent),
          advanceIndex: currentIndex,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error || "Evaluation failed");
        return;
      }
      setSessionAnswers((prev) => ({ ...prev, [q.id]: json.answer }));
      setSessionEvals((prev) => ({ ...prev, [q.id]: json.evaluation }));
      toast.success(`Evaluated (${json.evaluation.total_score}/100)`);
    } finally {
      setSubmittingAnswer(false);
    }
  }

  async function handleSaveImprovedVersion(questionId: string, improvedText: string) {
    if (!activeSession) return;
    setSavingImproved(true);
    try {
      const res = await fetch(`/api/interview/sessions/${activeSession.id}/answer`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questionId, savedImprovedAnswer: improvedText }),
      });
      const json = await res.json();
      if (res.ok) {
        setSessionAnswers((prev) => ({ ...prev, [questionId]: json.answer }));
        toast.success("Saved improved STAR / Coach version");
      }
    } finally {
      setSavingImproved(false);
    }
  }

  async function handleSessionAction(action: "pause" | "resume" | "complete" | "abandon") {
    if (!activeSession) return;
    stopVoiceCapture();
    const res = await fetch(`/api/interview/sessions/${activeSession.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, currentIndex }),
    });
    const json = await res.json();
    if (!res.ok) {
      toast.error(json.error || "Session action failed");
      return;
    }
    setActiveSession(json.session);
    toast.success(
      action === "complete"
        ? `Session completed — overall score ${json.session.overall_score ?? 0}/100`
        : `Session ${action}d`
    );
    await loadCoachData();
  }

  async function handleCreateSchedule() {
    if (!schedCompany.trim() || !schedTitle.trim()) {
      toast.error("Company and Job Title are required");
      return;
    }
    setSavingSchedule(true);
    try {
      const res = await fetch("/api/interview/schedules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyName: schedCompany.trim(),
          jobTitle: schedTitle.trim(),
          interviewDate: schedDate,
          interviewTime: schedTime,
          timezone: schedTz,
          interviewType: schedType,
          locationOrLink: schedLink.trim() || null,
          notes: schedNotes.trim() || null,
          reminderOffsetsMinutes: schedOffsets,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error || "Could not schedule interview");
        return;
      }
      toast.success(
        `Interview scheduled (${json.reminderSync?.created || 0} Telegram reminder(s) queued).`
      );
      setSchedCompany("");
      setSchedTitle("");
      setSchedLink("");
      setSchedNotes("");
      await loadCoachData();
    } finally {
      setSavingSchedule(false);
    }
  }

  async function handleScheduleUpdate(
    id: string,
    updates: Record<string, unknown>,
    successMsg: string
  ) {
    const res = await fetch("/api/interview/schedules", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, ...updates }),
    });
    if (res.ok) {
      toast.success(successMsg);
      setRescheduleTarget(null);
      await loadCoachData();
    } else {
      toast.error("Schedule update failed");
    }
  }

  async function handleDeleteSchedule(id: string) {
    const res = await fetch(`/api/interview/schedules?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      toast.success("Scheduled interview deleted");
      await loadCoachData();
    }
  }

  async function handleSaveSettings(nextSettings: Partial<InterviewSettingsRecord>) {
    setSavingSettings(true);
    try {
      const res = await fetch("/api/interview", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(nextSettings),
      });
      if (res.ok) {
        toast.success("Interview Coach preferences saved");
        await loadCoachData();
      } else {
        toast.error("Could not save settings");
      }
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleClearHistory() {
    const res = await fetch("/api/interview", { method: "DELETE" });
    if (res.ok) {
      setActiveSession(null);
      setSessionQuestions([]);
      setConfirmClearHistory(false);
      toast.success("Interview practice history and kits cleared");
      await loadCoachData();
    }
  }

  if (loading || !payload) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-emerald-500 border-t-transparent" />
      </div>
    );
  }

  const { adminConfig, settings, progress, preparations, sessions, schedules, matchedJobs, resumeSummary } =
    payload;
  const currentQ = sessionQuestions[currentIndex] || null;
  const currentEval = currentQ ? sessionEvals[currentQ.id] : null;
  const currentAnswer = currentQ ? sessionAnswers[currentQ.id] : null;

  return (
    <div className="space-y-6">
      {liveSession && (
        <LiveInterviewRoom
          session={liveSession}
          adminConfig={adminConfig}
          priorSessions={sessions}
          retainAudioConsent={Boolean(settings.retain_audio_consent)}
          onSessionUpdated={(updated) => {
            setLiveSession(updated);
            loadCoachData();
          }}
          onExit={() => {
            setLiveSession(null);
            loadCoachData();
          }}
        />
      )}

      {/* Header & Disabled Notice */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold flex items-center gap-2">
            <GraduationCap className="h-6 w-6 text-emerald-500" />
            BENZWELL AI Interview Coach
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Realistic Male/Female AI Coach avatar, 13+ languages, live voice/text interviews, STAR coaching & QStash reminders.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {resumeSummary ? (
            <Badge variant="emerald">
              Resume Grounded: {resumeSummary.skillsCount} skills · {resumeSummary.experienceCount} roles
            </Badge>
          ) : (
            <Badge variant="amber">No Resume Uploaded Yet (Add Context Mode)</Badge>
          )}
          <Button size="sm" onClick={() => setSubTab("studio")}>
            <Mic className="h-3.5 w-3.5" /> Live Avatar Room
          </Button>
          <Button size="sm" variant="secondary" onClick={loadCoachData}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
        </div>
      </div>

      {!adminConfig.enabled && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-700 dark:text-amber-300 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          Interview Coach generation is currently paused by Superadmin. Existing history and calendar schedules remain visible.
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {(
          [
            { id: "overview", label: "Overview & Progress", icon: TrendingUp },
            { id: "preparations", label: "Preparation Kits", icon: Sparkles },
            { id: "studio", label: "Mock Interview Studio", icon: Mic },
            { id: "library", label: "Question Library", icon: Bookmark },
            { id: "calendar", label: "Interview Calendar", icon: Calendar },
            { id: "history", label: "Practice History", icon: History },
            { id: "settings", label: "Coach Settings", icon: Settings },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = subTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setSubTab(item.id)}
              className={`flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium whitespace-nowrap transition ${
                active
                  ? "bg-emerald-500 text-slate-950 font-semibold"
                  : "bg-white dark:bg-[#0D162B] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-emerald-500/40"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* OVERVIEW & PROGRESS */}
      {subTab === "overview" && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardContent className="p-5">
                <p className="text-xs text-slate-500">Completed Mock Sessions</p>
                <p className="text-2xl font-bold mt-1">{progress.completed_sessions}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-5">
                <p className="text-xs text-slate-500">Average Practice Score</p>
                <p className="text-2xl font-bold mt-1 text-emerald-500">{progress.average_score}/100</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-5">
                <p className="text-xs text-slate-500">Technical Score Avg</p>
                <p className="text-2xl font-bold mt-1">{progress.technical_score}/100</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-5">
                <p className="text-xs text-slate-500">Behavioral / Comm Avg</p>
                <p className="text-2xl font-bold mt-1">
                  {Math.round(((progress.behavioral_score || 0) + (progress.communication_score || 0)) / 2)}/100
                </p>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Score Trend</CardTitle>
                <CardDescription>Practice session score progression over time</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {progress.score_history.length === 0 ? (
                  <p className="text-sm text-slate-500">
                    Complete your first Mock Interview session to unlock longitudinal trend analytics.
                  </p>
                ) : (
                  progress.score_history.map((pt) => (
                    <div key={pt.sessionId} className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="truncate font-medium">{pt.title} ({pt.date})</span>
                        <span className="font-semibold">{pt.score}/100</span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-emerald-500"
                          style={{ width: `${Math.min(100, Math.max(4, pt.score))}%` }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Improvement Recommendations</CardTitle>
                <CardDescription>Target weak areas detected from recent evaluations</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <p className="text-xs font-semibold text-slate-500 mb-1.5">Weak / Focus Skills</p>
                  <div className="flex flex-wrap gap-1.5">
                    {progress.weak_skills.length === 0 ? (
                      <span className="text-xs text-slate-500">No weak skills flagged yet.</span>
                    ) : (
                      progress.weak_skills.map((skill) => (
                        <Badge key={skill} variant="amber">{skill}</Badge>
                      ))
                    )}
                  </div>
                </div>

                {progress.recurring_mistakes.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold text-slate-500 mb-1">Recurring Gaps</p>
                    <ul className="list-disc pl-4 space-y-1 text-xs text-slate-600 dark:text-slate-300">
                      {progress.recurring_mistakes.map((m, idx) => (
                        <li key={idx}>{m}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {progress.recommended_topics.length > 0 && (
                  <div className="space-y-2">
                    {progress.recommended_topics.slice(0, 2).map((rec, i) => (
                      <div key={i} className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 text-xs">
                        <p className="font-semibold">{rec.topic}</p>
                        <p className="text-slate-500 mt-0.5">{rec.exercise}</p>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    onClick={() =>
                      handleStartSession({
                        companyName:
                          preparations[0]?.company_name ||
                          matchedJobs[0]?.job?.company ||
                          "Target Company",
                        jobTitle:
                          preparations[0]?.job_title ||
                          resumeSummary?.targetRoles?.[0] ||
                          "Software Engineer",
                        interviewType: "mixed",
                        focusWeaknesses: progress.weak_skills,
                      })
                    }
                    loading={startingSession}
                  >
                    <Play className="h-3.5 w-3.5" /> Start Targeted Weakness Practice
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setSubTab("preparations")}>
                    <Sparkles className="h-3.5 w-3.5" /> Generate Prep Kit
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#091224] p-3.5 text-xs text-slate-500 flex items-start gap-2">
            <Info className="h-4 w-4 text-sky-500 shrink-0 mt-0.5" />
            Practice scores and AI suggestions help structure your preparation and never guarantee actual hiring results. BENZWELL AI only builds sample answers from your verified resume or prompts you where details are missing.
          </div>
        </div>
      )}

      {/* PREPARATION KITS */}
      {subTab === "preparations" && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="lg:col-span-4 space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Generate Preparation Kit</CardTitle>
                <CardDescription>Auto-research company context & tailored 10-category questions</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {matchedJobs.length > 0 && (
                  <div>
                    <label className="text-xs font-medium text-slate-500">Pick Matched Job (Optional)</label>
                    <Select
                      value={prepJobId}
                      onChange={(e) => {
                        const jid = e.target.value;
                        setPrepJobId(jid);
                        const found = matchedJobs.find((m) => m.job_id === jid);
                        if (found?.job) {
                          setPrepCompany(found.job.company);
                          setPrepTitle(found.job.title);
                          setPrepWebsite(found.job.company_website || "");
                        }
                      }}
                    >
                      <option value="">-- Custom Role / Manual Entry --</option>
                      {matchedJobs.map((m) => (
                        <option key={m.job_id} value={m.job_id}>
                          {m.job?.title} — {m.job?.company} ({m.match_score}%)
                        </option>
                      ))}
                    </Select>
                  </div>
                )}

                <div>
                  <label className="text-xs font-medium text-slate-500">Company Name *</label>
                  <Input
                    value={prepCompany}
                    onChange={(e) => setPrepCompany(e.target.value)}
                    placeholder="e.g. Stripe"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-500">Target Job Title *</label>
                  <Input
                    value={prepTitle}
                    onChange={(e) => setPrepTitle(e.target.value)}
                    placeholder="e.g. Backend Engineer"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-500">Company Website (Optional)</label>
                  <Input
                    value={prepWebsite}
                    onChange={(e) => setPrepWebsite(e.target.value)}
                    placeholder="https://company.com"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs font-medium text-slate-500">Difficulty</label>
                    <Select
                      value={prepDifficulty}
                      onChange={(e) => setPrepDifficulty(e.target.value as InterviewDifficulty)}
                    >
                      <option value="Beginner">Beginner</option>
                      <option value="Intermediate">Intermediate</option>
                      <option value="Advanced">Advanced</option>
                      <option value="Expert">Expert</option>
                    </Select>
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-500">Questions</label>
                    <Input
                      type="number"
                      min={3}
                      max={adminConfig.max_question_count}
                      value={prepCount}
                      onChange={(e) => setPrepCount(Number(e.target.value) || 10)}
                    />
                  </div>
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-500">Job Description Notes (Optional)</label>
                  <Textarea
                    rows={3}
                    value={prepDesc}
                    onChange={(e) => setPrepDesc(e.target.value)}
                    placeholder="Paste key responsibilities or tech stack..."
                  />
                </div>

                <Button
                  className="w-full"
                  onClick={() => handleCreatePrep(false)}
                  loading={creatingPrep}
                  disabled={!adminConfig.enabled}
                >
                  <Sparkles className="h-4 w-4" /> Generate Kit
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Your Prep Kits ({preparations.length})</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 max-h-96 overflow-y-auto">
                {preparations.length === 0 ? (
                  <p className="text-xs text-slate-500">No preparation kits yet.</p>
                ) : (
                  preparations.map((prep) => (
                    <div
                      key={prep.id}
                      onClick={() => setSelectedPrepId(prep.id)}
                      className={`cursor-pointer rounded-xl border p-3 transition ${
                        activePrep?.id === prep.id
                          ? "border-emerald-500 bg-emerald-500/10"
                          : "border-slate-200 dark:border-slate-800 hover:border-slate-300"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold">{prep.job_title}</p>
                          <p className="text-xs text-slate-500">{prep.company_name}</p>
                        </div>
                        <Badge variant="slate">{prep.difficulty}</Badge>
                      </div>
                      <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
                        <span>{prep.questions?.length ?? prep.question_count} questions · {prep.generation_source}</span>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeletePrep(prep.id);
                          }}
                          className="text-rose-500 hover:text-rose-400"
                          title="Delete kit"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>

          <div className="lg:col-span-8 space-y-4">
            {!activePrep ? (
              <Card>
                <CardContent className="p-10 text-center text-sm text-slate-500">
                  Generate or select an interview preparation kit to inspect Company Intelligence and personalized questions.
                </CardContent>
              </Card>
            ) : (
              <>
                {/* Company Intelligence Brief */}
                <Card>
                  <CardHeader className="flex flex-row items-start justify-between gap-4">
                    <div>
                      <CardTitle>
                        {activePrep.job_title} — {activePrep.company_name}
                      </CardTitle>
                      <CardDescription>
                        Verified Public Company Facts vs. AI Preparation Suggestions
                      </CardDescription>
                    </div>
                    <Button
                      size="sm"
                      onClick={() =>
                        handleStartSession({
                          preparationId: activePrep.id,
                          companyName: activePrep.company_name,
                          jobTitle: activePrep.job_title,
                        })
                      }
                      loading={startingSession}
                    >
                      <Play className="h-3.5 w-3.5" /> Start Mock From Kit
                    </Button>
                  </CardHeader>
                  <CardContent className="space-y-4 text-xs">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge
                        variant={
                          activePrep.company_intelligence.research_status === "verified"
                            ? "emerald"
                            : activePrep.company_intelligence.research_status === "partial"
                              ? "amber"
                              : "slate"
                        }
                      >
                        Company Info: {activePrep.company_intelligence.research_status}
                      </Badge>
                      {activePrep.company_intelligence.limitation_note && (
                        <span className="text-amber-600 dark:text-amber-400">
                          {activePrep.company_intelligence.limitation_note}
                        </span>
                      )}
                    </div>

                    <div className="grid gap-4 md:grid-cols-2">
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
                        <p className="font-semibold text-emerald-600 dark:text-emerald-400">
                          Verified Public Company Overview
                        </p>
                        <p className="text-slate-600 dark:text-slate-300">
                          {activePrep.company_intelligence.verified_facts.overview}
                        </p>
                        <p>
                          <strong>Industry:</strong> {activePrep.company_intelligence.verified_facts.industry}
                        </p>
                        <p>
                          <strong>Model:</strong> {activePrep.company_intelligence.verified_facts.business_model}
                        </p>
                        {activePrep.company_intelligence.sources.length > 0 && (
                          <div className="pt-1 space-y-1">
                            <p className="font-semibold">Cited Sources:</p>
                            {activePrep.company_intelligence.sources.map((src, i) => (
                              <a
                                key={i}
                                href={src.url}
                                target="_blank"
                                rel="noreferrer"
                                className="flex items-center gap-1 text-sky-500 hover:underline"
                              >
                                <ExternalLink className="h-3 w-3" /> {src.title}
                              </a>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
                        <p className="font-semibold text-sky-600 dark:text-sky-400">
                          AI Preparation Focus Suggestions
                        </p>
                        <p className="text-slate-600 dark:text-slate-300">
                          {activePrep.company_intelligence.ai_preparation_suggestions.role_summary}
                        </p>
                        <div>
                          <p className="font-semibold mb-1">Likely Topics:</p>
                          <div className="flex flex-wrap gap-1">
                            {activePrep.company_intelligence.ai_preparation_suggestions.possible_interview_topics.map(
                              (t, idx) => (
                                <Badge key={idx} variant="blue">{t}</Badge>
                              )
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                {/* Question Bank */}
                <Card>
                  <CardHeader className="flex flex-row items-center justify-between gap-2 flex-wrap">
                    <CardTitle>Tailored Questions ({filteredPrepQuestions.length})</CardTitle>
                    <Select
                      className="w-48"
                      value={prepCategoryFilter}
                      onChange={(e) => setPrepCategoryFilter(e.target.value)}
                    >
                      {CATEGORIES.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </Select>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {filteredPrepQuestions.map((q, idx) => (
                      <div
                        key={q.id}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2 flex-wrap">
                            <Badge variant="blue">{q.category}</Badge>
                            <Badge variant="slate">{q.skill_evaluated}</Badge>
                            {q.needs_user_context && (
                              <Badge variant="amber">Needs Your Context</Badge>
                            )}
                          </div>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleToggleBookmark(q)}
                          >
                            <Bookmark
                              className={`h-3.5 w-3.5 ${
                                q.saved_for_practice ? "fill-emerald-500 text-emerald-500" : ""
                              }`}
                            />
                            {q.saved_for_practice ? "Saved" : "Save"}
                          </Button>
                        </div>

                        <p className="text-sm font-semibold">
                          Q{idx + 1}. {q.question_text}
                        </p>
                        <p className="text-slate-500">
                          <strong>Why it matters:</strong> {q.why_it_matters}
                        </p>
                        <p className="text-slate-500">
                          <strong>Suggested Structure:</strong> {q.suggested_structure}
                        </p>
                        {q.needs_user_context && q.context_prompt && (
                          <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 p-2 text-amber-700 dark:text-amber-300">
                            {q.context_prompt}
                          </div>
                        )}
                        <details className="rounded-lg bg-slate-50 dark:bg-[#081020] p-2.5">
                          <summary className="cursor-pointer font-semibold text-emerald-600 dark:text-emerald-400">
                            View Resume-Grounded Guidance & Sample Outline
                          </summary>
                          <p className="mt-2 text-slate-600 dark:text-slate-300">{q.sample_answer}</p>
                        </details>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              </>
            )}
          </div>
        </div>
      )}

      {/* MOCK INTERVIEW STUDIO */}
      {subTab === "studio" && (
        <div className="space-y-6">
          {!activeSession ? (
            <div className="space-y-6">
              {/* Pre-Interview Live Avatar & Multilingual Setup */}
              <Card>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle className="flex items-center gap-2">
                        <Sparkles className="h-5 w-5 text-emerald-500" />
                        Live Face-to-Face AI Interview Setup
                      </CardTitle>
                      <CardDescription>
                        Choose your animated AI coach, spoken language, experience level, difficulty & duration before entering the virtual interview room
                      </CardDescription>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setShowClassicDrill((v) => !v)}
                    >
                      {showClassicDrill ? "Back to Live Setup" : "Use Classic Text/Prep Drill"}
                    </Button>
                  </div>
                </CardHeader>

                {!showClassicDrill ? (
                  <CardContent className="space-y-6">
                    {/* A. Choose Coach Gender + Live Preview */}
                    <div className="space-y-2">
                      <label className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                        1. Choose Your AI Interviewer
                      </label>
                      <div className="grid gap-4 md:grid-cols-2">
                        {(["female", "male"] as const).map((g) => {
                          const spec = getLanguageSpec(customLangBcp.trim() || interviewLanguage);
                          const cName = g === "female" ? spec.coachNameFemale : spec.coachNameMale;
                          const selected = coachGender === g;
                          return (
                            <div
                              key={g}
                              onClick={() => setCoachGender(g)}
                              className={`cursor-pointer rounded-2xl border p-3 space-y-3 transition ${
                                selected
                                  ? "border-emerald-500 bg-emerald-500/5 ring-2 ring-emerald-500/20"
                                  : "border-slate-200 dark:border-slate-800 hover:border-slate-400"
                              }`}
                            >
                              <HumanAvatarStage
                                gender={g}
                                coachName={cName}
                                roleTitle={g === "female" ? "Senior Female Interviewer" : "Senior Male Interviewer"}
                                variant="preview"
                                liveState={
                                  previewSpeakingGender === g
                                    ? "COACH_SPEAKING"
                                    : selected
                                      ? "READY"
                                      : "INITIALIZING"
                                }
                                mouthOpenness={previewSpeakingGender === g ? previewMouthLevel : 0}
                                mouthWide={previewSpeakingGender === g ? previewMouthWide : 0.15}
                              />
                              <div className="flex items-center justify-between px-1">
                                <div>
                                  <p className="text-sm font-semibold">
                                    {g === "female" ? "Female AI Coach" : "Male AI Coach"} ({cName})
                                  </p>
                                  <p className="text-[11px] text-slate-500">
                                    Matched {spec.label} {g} voice & animated avatar
                                  </p>
                                </div>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handlePreviewVoice(g);
                                  }}
                                >
                                  <Volume2 className="h-3.5 w-3.5" /> Test Voice
                                </Button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* B & C. Language + Interview Configuration */}
                    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                      <div>
                        <label className="text-xs font-medium text-slate-500 flex items-center gap-1 mb-1">
                          <Languages className="h-3.5 w-3.5" /> 2. Interview Language
                        </label>
                        <Select
                          value={interviewLanguage}
                          onChange={(e) => {
                            setInterviewLanguage(e.target.value);
                            setCustomLangBcp("");
                          }}
                        >
                          {INTERVIEW_LANGUAGES.map((l) => (
                            <option key={l.code} value={l.code}>
                              {l.label} — {l.nativeLabel}
                            </option>
                          ))}
                        </Select>
                      </div>

                      <div>
                        <label className="text-xs font-medium text-slate-500 block mb-1">
                          Other Supported Locale (Optional BCP-47)
                        </label>
                        <Input
                          value={customLangBcp}
                          onChange={(e) => setCustomLangBcp(e.target.value)}
                          placeholder="e.g. it-IT, ko-KR, nl-NL"
                        />
                      </div>

                      <div>
                        <label className="text-xs font-medium text-slate-500 block mb-1">
                          Interview Type
                        </label>
                        <Select
                          value={setupType}
                          onChange={(e) => setSetupType(e.target.value as SetupInterviewType)}
                        >
                          <option value="General">General</option>
                          <option value="HR">HR</option>
                          <option value="Technical">Technical</option>
                          <option value="Behavioral">Behavioral</option>
                          <option value="Managerial">Managerial</option>
                          <option value="Custom">Custom Focus</option>
                        </Select>
                      </div>

                      {setupType === "Custom" && (
                        <div className="md:col-span-2 lg:col-span-3">
                          <label className="text-xs font-medium text-slate-500 block mb-1">
                            Custom Focus Topic
                          </label>
                          <Input
                            value={customTopic}
                            onChange={(e) => setCustomTopic(e.target.value)}
                            placeholder="e.g. System Design, React Performance, Product Strategy..."
                          />
                        </div>
                      )}

                      <div>
                        <label className="text-xs font-medium text-slate-500 block mb-1">
                          Experience Level
                        </label>
                        <Select
                          value={expLevel}
                          onChange={(e) => setExpLevel(e.target.value as ExperienceLevel)}
                        >
                          <option value="Fresher">Fresher</option>
                          <option value="Entry-Level">Entry-Level</option>
                          <option value="Intermediate">Intermediate</option>
                          <option value="Experienced">Experienced</option>
                        </Select>
                      </div>

                      <div>
                        <label className="text-xs font-medium text-slate-500 block mb-1">
                          Difficulty
                        </label>
                        <Select
                          value={setupDifficulty}
                          onChange={(e) => setSetupDifficulty(e.target.value as SetupDifficulty)}
                        >
                          <option value="Easy">Easy</option>
                          <option value="Medium">Medium</option>
                          <option value="Hard">Hard</option>
                        </Select>
                      </div>

                      <div>
                        <label className="text-xs font-medium text-slate-500 block mb-1">
                          Duration
                        </label>
                        <Select
                          value={String(setupDuration)}
                          onChange={(e) => setSetupDuration(Number(e.target.value))}
                        >
                          <option value="10">10 Minutes</option>
                          <option value="15">15 Minutes</option>
                          <option value="30">30 Minutes</option>
                          <option value="45">45 Minutes</option>
                        </Select>
                      </div>

                      <div>
                        <label className="text-xs font-medium text-slate-500 block mb-1">
                          Target Job Role * (Auto-filled from Resume/Profile)
                        </label>
                        <Input
                          value={mockTitle}
                          onChange={(e) => setMockTitle(e.target.value)}
                          placeholder="e.g. Backend Engineer"
                        />
                      </div>

                      <div>
                        <label className="text-xs font-medium text-slate-500 block mb-1">
                          Target Company (Optional)
                        </label>
                        <Input
                          value={mockCompany}
                          onChange={(e) => setMockCompany(e.target.value)}
                          placeholder="e.g. Stripe"
                        />
                      </div>

                      <div>
                        <label className="text-xs font-medium text-slate-500 block mb-1">
                          Audio Recording Privacy
                        </label>
                        <label className="flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 px-3 h-10 text-xs">
                          <input
                            type="checkbox"
                            checked={Boolean(settings.retain_audio_consent)}
                            onChange={(e) =>
                              handleSaveSettings({ retain_audio_consent: e.target.checked })
                            }
                          />
                          Enable local audio replay consent
                        </label>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                      <p className="text-xs text-slate-500">
                        Opens full-screen meeting room · Voice-only works cleanly without forcing camera · Transcript fallback included.
                      </p>
                      <Button
                        size="lg"
                        onClick={handleStartLiveInterview}
                        loading={startingSession}
                        disabled={!adminConfig.enabled}
                      >
                        <Play className="h-4 w-4" /> Start Interview
                      </Button>
                    </div>
                  </CardContent>
                ) : (
                  <CardContent className="grid gap-4 md:grid-cols-2">
                <div>
                  <label className="text-xs font-medium text-slate-500">Start From Prep Kit (Optional)</label>
                  <Select
                    value={mockPrepId}
                    onChange={(e) => {
                      const pid = e.target.value;
                      setMockPrepId(pid);
                      const p = preparations.find((x) => x.id === pid);
                      if (p) {
                        setMockCompany(p.company_name);
                        setMockTitle(p.job_title);
                      }
                    }}
                  >
                    <option value="">-- Custom Mock Session --</option>
                    {preparations.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.job_title} — {p.company_name}
                      </option>
                    ))}
                  </Select>
                </div>

                <div>
                  <label className="text-xs font-medium text-slate-500">Interview Type</label>
                  <Select
                    value={mockType}
                    onChange={(e) => setMockType(e.target.value as InterviewType)}
                  >
                    <option value="mixed">Mixed (Full Interview)</option>
                    <option value="technical">Technical</option>
                    <option value="behavioral">Behavioral (STAR)</option>
                    <option value="hr">HR Screening</option>
                    <option value="situational">Situational</option>
                    <option value="company">Company Fit</option>
                    <option value="role">Role-Specific</option>
                    <option value="problem_solving">Problem Solving</option>
                    <option value="communication">Communication</option>
                    <option value="leadership">Leadership</option>
                  </Select>
                </div>

                <div>
                  <label className="text-xs font-medium text-slate-500">Company Name *</label>
                  <Input
                    value={mockCompany}
                    onChange={(e) => setMockCompany(e.target.value)}
                    placeholder="e.g. Google"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-500">Job Title *</label>
                  <Input
                    value={mockTitle}
                    onChange={(e) => setMockTitle(e.target.value)}
                    placeholder="e.g. Full-Stack Engineer"
                  />
                </div>

                <div>
                  <label className="text-xs font-medium text-slate-500">Difficulty</label>
                  <Select
                    value={mockDifficulty}
                    onChange={(e) => setMockDifficulty(e.target.value as InterviewDifficulty)}
                  >
                    <option value="Beginner">Beginner</option>
                    <option value="Intermediate">Intermediate</option>
                    <option value="Advanced">Advanced</option>
                    <option value="Expert">Expert</option>
                  </Select>
                </div>

                <div>
                  <label className="text-xs font-medium text-slate-500">Interview Mode</label>
                  <Select
                    value={mockMode}
                    onChange={(e) => setMockMode(e.target.value as "text" | "voice")}
                  >
                    <option value="text">Text Interview Mode</option>
                    <option value="voice" disabled={!adminConfig.voice_enabled}>
                      Voice Mode {adminConfig.voice_enabled ? "(Speech + Fallback)" : "(Disabled by Admin)"}
                    </option>
                  </Select>
                </div>

                <div>
                  <label className="text-xs font-medium text-slate-500">Question Count</label>
                  <Input
                    type="number"
                    min={1}
                    max={adminConfig.max_question_count}
                    value={mockCount}
                    onChange={(e) => setMockCount(Number(e.target.value) || 6)}
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-500">Duration Target (minutes)</label>
                  <Input
                    type="number"
                    min={5}
                    max={adminConfig.max_session_duration_minutes}
                    value={mockDuration}
                    onChange={(e) => setMockDuration(Number(e.target.value) || 25)}
                  />
                </div>

                <div className="md:col-span-2 flex justify-end">
                  <Button onClick={() => handleStartSession()} loading={startingSession} disabled={!adminConfig.enabled}>
                    <Play className="h-4 w-4" /> Start Classic Mock Interview
                  </Button>
                </div>
                  </CardContent>
                )}
              </Card>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Session Header Controls */}
              <Card>
                <CardContent className="p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm">{activeSession.title}</span>
                      <Badge variant={activeSession.status === "completed" ? "emerald" : "blue"}>
                        {activeSession.status}
                      </Badge>
                      <Badge variant="slate">{activeSession.mode.toUpperCase()}</Badge>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Question {currentIndex + 1} of {sessionQuestions.length} · Elapsed {formatSeconds(elapsedSeconds)}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    {activeSession.status === "active" && (
                      <Button size="sm" variant="secondary" onClick={() => handleSessionAction("pause")}>
                        <Pause className="h-3.5 w-3.5" /> Pause
                      </Button>
                    )}
                    {activeSession.status === "paused" && (
                      <Button size="sm" variant="secondary" onClick={() => handleSessionAction("resume")}>
                        <Play className="h-3.5 w-3.5" /> Resume
                      </Button>
                    )}
                    {activeSession.status !== "completed" && (
                      <Button size="sm" onClick={() => handleSessionAction("complete")}>
                        <CheckCircle2 className="h-3.5 w-3.5" /> Finish & Generate Report
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        stopVoiceCapture();
                        setActiveSession(null);
                      }}
                    >
                      Close Player
                    </Button>
                  </div>
                </CardContent>
              </Card>

              {/* Completed End-of-Session Report */}
              {activeSession.status === "completed" && (
                <Card className="border-emerald-500/40">
                  <CardHeader>
                    <CardTitle className="flex items-center justify-between">
                      <span>End-of-Session Performance Report</span>
                      <Badge variant={scoreVariant(activeSession.overall_score ?? 0)}>
                        Overall: {activeSession.overall_score ?? 0}/100
                      </Badge>
                    </CardTitle>
                    <CardDescription>
                      Technical: {activeSession.technical_score ?? 0} · Communication:{" "}
                      {activeSession.communication_score ?? 0} · Behavioral:{" "}
                      {activeSession.behavioral_score ?? 0}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3 text-xs">
                    {Array.isArray(activeSession.report_summary?.strengths) && (
                      <div>
                        <p className="font-semibold text-emerald-500">Observed Strengths</p>
                        <ul className="list-disc pl-4 mt-1">
                          {(activeSession.report_summary.strengths as string[]).map((s, i) => (
                            <li key={i}>{s}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {Array.isArray(activeSession.report_summary?.priority_improvements) && (
                      <div>
                        <p className="font-semibold text-amber-500">Priority Improvements</p>
                        <ul className="list-disc pl-4 mt-1">
                          {(activeSession.report_summary.priority_improvements as string[]).map((s, i) => (
                            <li key={i}>{s}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {Boolean(activeSession.report_summary?.star_readiness) && (
                      <p>
                        <strong>STAR Readiness:</strong>{" "}
                        {String(activeSession.report_summary.star_readiness)}
                      </p>
                    )}
                  </CardContent>
                </Card>
              )}

              {/* Active Question & Answer Area */}
              {currentQ && (
                <div className="grid gap-6 lg:grid-cols-12">
                  <Card className="lg:col-span-7">
                    <CardHeader>
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2">
                          <Badge variant="blue">{currentQ.category}</Badge>
                          <Badge variant="slate">{currentQ.skill_evaluated}</Badge>
                        </div>
                        <div className="flex gap-1.5">
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={currentIndex === 0}
                            onClick={() => {
                              const nextIdx = currentIndex - 1;
                              setCurrentIndex(nextIdx);
                              const prevQ = sessionQuestions[nextIdx];
                              setAnswerDraft(prevQ ? sessionAnswers[prevQ.id]?.answer_text || "" : "");
                            }}
                          >
                            Prev
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={currentIndex >= sessionQuestions.length - 1}
                            onClick={() => {
                              const nextIdx = currentIndex + 1;
                              setCurrentIndex(nextIdx);
                              const nextQ = sessionQuestions[nextIdx];
                              setAnswerDraft(nextQ ? sessionAnswers[nextQ.id]?.answer_text || "" : "");
                            }}
                          >
                            Next
                          </Button>
                        </div>
                      </div>
                      <CardTitle className="pt-2 text-base">{currentQ.question_text}</CardTitle>
                      <CardDescription>
                        Tip: {currentQ.suggested_structure}
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      {activeSession.mode === "voice" && (
                        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#081020] p-3.5 space-y-2">
                          <div className="flex items-center justify-between flex-wrap gap-2">
                            <span className="text-xs font-semibold flex items-center gap-1.5">
                              {isRecording ? (
                                <Mic className="h-4 w-4 text-rose-500 animate-pulse" />
                              ) : (
                                <MicOff className="h-4 w-4 text-slate-400" />
                              )}
                              Voice Mode ({voiceSupported ? "Speech Recognition Ready" : "Fallback Text Mode"})
                            </span>
                            <div className="flex items-center gap-2">
                              {!isRecording ? (
                                <Button size="sm" variant="secondary" onClick={startVoiceCapture} disabled={!voiceSupported}>
                                  <Mic className="h-3.5 w-3.5" /> Start Speaking
                                </Button>
                              ) : (
                                <Button size="sm" variant="danger" onClick={stopVoiceCapture}>
                                  <Square className="h-3.5 w-3.5" /> Stop Mic
                                </Button>
                              )}
                            </div>
                          </div>
                          {voiceError && <p className="text-xs text-amber-500">{voiceError}</p>}
                          <label className="flex items-center gap-2 text-[11px] text-slate-500">
                            <input
                              type="checkbox"
                              checked={Boolean(payload.settings.retain_audio_consent)}
                              onChange={(e) =>
                                handleSaveSettings({ retain_audio_consent: e.target.checked })
                              }
                            />
                            Explicitly allow retaining voice session metadata (default: transcript-only)
                          </label>
                        </div>
                      )}

                      <Textarea
                        rows={7}
                        value={answerDraft}
                        onChange={(e) => setAnswerDraft(e.target.value)}
                        placeholder="Type or speak your answer clearly. Include specific context, actions you took, and measurable results..."
                      />

                      <div className="flex items-center justify-between">
                        <span className="text-xs text-slate-500">
                          {answerDraft.trim() ? answerDraft.trim().split(/\s+/).length : 0} words
                        </span>
                        <Button onClick={handleSubmitAnswer} loading={submittingAnswer}>
                          Submit Answer for AI Evaluation
                        </Button>
                      </div>
                    </CardContent>
                  </Card>

                  {/* Evaluation & STAR Coach Panel */}
                  <Card className="lg:col-span-5">
                    <CardHeader>
                      <CardTitle className="text-base flex items-center justify-between">
                        <span>Instant Evaluation & Coach</span>
                        {currentEval && (
                          <Badge variant={scoreVariant(currentEval.total_score)}>
                            {currentEval.total_score}/100
                          </Badge>
                        )}
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4 text-xs">
                      {!currentEval ? (
                        <p className="text-slate-500">
                          Submit your answer to see weighted rubric scores, missing points, and your STAR Method Coach breakdown.
                        </p>
                      ) : (
                        <>
                          <div className="grid grid-cols-2 gap-2">
                            {(
                              [
                                ["Relevance", currentEval.category_scores.relevance, currentEval.max_weights.relevance],
                                ["Technical", currentEval.category_scores.technical_accuracy, currentEval.max_weights.technical_accuracy],
                                ["Clarity", currentEval.category_scores.clarity, currentEval.max_weights.clarity],
                                ["Communication", currentEval.category_scores.communication, currentEval.max_weights.communication],
                                ["Structure", currentEval.category_scores.structure, currentEval.max_weights.structure],
                                ["Examples", currentEval.category_scores.practical_examples, currentEval.max_weights.practical_examples],
                              ] as const
                            ).map(([label, val, max]) => (
                              <div key={label} className="rounded-lg border border-slate-200 dark:border-slate-800 p-2">
                                <div className="flex justify-between">
                                  <span>{label}</span>
                                  <strong>{val}/{max}</strong>
                                </div>
                              </div>
                            ))}
                          </div>

                          {currentEval.star_analysis?.applicable && (
                            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-2">
                              <p className="font-semibold text-emerald-600 dark:text-emerald-400">
                                STAR Method Coach
                              </p>
                              <div className="flex flex-wrap gap-1.5">
                                {(
                                  [
                                    ["Situation", currentEval.star_analysis.situation_present],
                                    ["Task", currentEval.star_analysis.task_present],
                                    ["Action", currentEval.star_analysis.action_present],
                                    ["Result", currentEval.star_analysis.result_present],
                                  ] as const
                                ).map(([part, present]) => (
                                  <Badge key={part} variant={present ? "emerald" : "rose"}>
                                    {part}: {present ? "Present" : "Missing"}
                                  </Badge>
                                ))}
                              </div>
                              <p className="text-slate-600 dark:text-slate-300">
                                {currentEval.star_analysis.feedback}
                              </p>
                              {currentEval.star_analysis.improved_star_example && (
                                <div className="rounded-lg bg-white/70 dark:bg-[#081020] p-2.5 space-y-2">
                                  <p className="font-semibold">Stronger STAR Version:</p>
                                  <p className="text-slate-600 dark:text-slate-300">
                                    {currentEval.star_analysis.improved_star_example}
                                  </p>
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    loading={savingImproved}
                                    onClick={() =>
                                      handleSaveImprovedVersion(
                                        currentQ.id,
                                        currentEval.star_analysis.improved_star_example
                                      )
                                    }
                                  >
                                    <Save className="h-3.5 w-3.5" />{" "}
                                    {currentAnswer?.saved_improved_answer
                                      ? "Improved Answer Saved"
                                      : "Save Improved STAR Version"}
                                  </Button>
                                </div>
                              )}
                            </div>
                          )}

                          <div>
                            <p className="font-semibold text-emerald-500 mb-1">Strengths</p>
                            <ul className="list-disc pl-4 space-y-0.5">
                              {currentEval.strengths.map((s, i) => (
                                <li key={i}>{s}</li>
                              ))}
                            </ul>
                          </div>

                          {currentEval.missing_points.length > 0 && (
                            <div>
                              <p className="font-semibold text-amber-500 mb-1">Missing Points</p>
                              <ul className="list-disc pl-4 space-y-0.5">
                                {currentEval.missing_points.map((m, i) => (
                                  <li key={i}>{m}</li>
                                ))}
                              </ul>
                            </div>
                          )}

                          <details className="rounded-lg bg-slate-50 dark:bg-[#081020] p-2.5">
                            <summary className="cursor-pointer font-semibold">Coach Improved Answer</summary>
                            <p className="mt-1.5 text-slate-600 dark:text-slate-300">
                              {currentEval.improved_answer}
                            </p>
                          </details>

                          <p className="text-[11px] text-slate-500">{currentEval.disclaimer}</p>
                        </>
                      )}
                    </CardContent>
                  </Card>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* QUESTION LIBRARY */}
      {subTab === "library" && (
        <Card>
          <CardHeader>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle>Saved Question Library ({filteredLibraryQuestions.length})</CardTitle>
                <CardDescription>Bookmarked practice questions & personal outlines</CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <Input
                  className="w-52"
                  placeholder="Search questions or skills..."
                  value={libraryQuery}
                  onChange={(e) => setLibraryQuery(e.target.value)}
                />
                <Select
                  className="w-40"
                  value={libraryCategory}
                  onChange={(e) => setLibraryCategory(e.target.value)}
                >
                  {CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </Select>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {filteredLibraryQuestions.length === 0 ? (
              <p className="text-sm text-slate-500">
                No bookmarked questions yet. Save any question inside Preparation Kits to build your personal drill deck.
              </p>
            ) : (
              filteredLibraryQuestions.map((q) => (
                <div key={q.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <div className="flex gap-1.5">
                      <Badge variant="blue">{q.category}</Badge>
                      <Badge variant="slate">{q.difficulty}</Badge>
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => handleToggleBookmark(q)}>
                      Remove
                    </Button>
                  </div>
                  <p className="text-sm font-semibold">{q.question_text}</p>
                  <p className="text-slate-500">{q.sample_answer}</p>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {/* INTERVIEW CALENDAR */}
      {subTab === "calendar" && (
        <div className="grid gap-6 lg:grid-cols-12">
          <Card className="lg:col-span-5">
            <CardHeader>
              <CardTitle>Schedule Real Interview</CardTitle>
              <CardDescription>
                Automatic QStash + Telegram reminders queued in your exact local timezone
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                <label className="text-xs font-medium text-slate-500">Company *</label>
                <Input
                  value={schedCompany}
                  onChange={(e) => setSchedCompany(e.target.value)}
                  placeholder="e.g. Stripe"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500">Role / Position *</label>
                <Input
                  value={schedTitle}
                  onChange={(e) => setSchedTitle(e.target.value)}
                  placeholder="e.g. Senior Backend Engineer"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs font-medium text-slate-500">Date</label>
                  <Input
                    type="date"
                    value={schedDate}
                    onChange={(e) => setSchedDate(e.target.value)}
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-500">Time (24h)</label>
                  <Input
                    type="time"
                    value={schedTime}
                    onChange={(e) => setSchedTime(e.target.value)}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs font-medium text-slate-500">Timezone</label>
                  <Select value={schedTz} onChange={(e) => setSchedTz(e.target.value)}>
                    {TIMEZONE_OPTIONS.map((tz) => (
                      <option key={tz} value={tz}>{tz}</option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-500">Round Type</label>
                  <Input
                    value={schedType}
                    onChange={(e) => setSchedType(e.target.value)}
                    placeholder="Technical / HR / System Design"
                  />
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500">Meeting Link or Location</label>
                <Input
                  value={schedLink}
                  onChange={(e) => setSchedLink(e.target.value)}
                  placeholder="https://meet.google.com/..."
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500">Reminder Windows</label>
                <div className="flex flex-wrap gap-3 mt-1 text-xs">
                  {(
                    [
                      [1440, "24h before"],
                      [180, "3h before"],
                      [30, "30m before"],
                    ] as const
                  ).map(([mins, label]) => (
                    <label key={mins} className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={schedOffsets.includes(mins)}
                        onChange={(e) =>
                          setSchedOffsets((prev) =>
                            e.target.checked
                              ? Array.from(new Set([...prev, mins]))
                              : prev.filter((x) => x !== mins)
                          )
                        }
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500">Preparation Notes</label>
                <Textarea
                  rows={2}
                  value={schedNotes}
                  onChange={(e) => setSchedNotes(e.target.value)}
                  placeholder="Interviewer names, focus areas..."
                />
              </div>
              <Button className="w-full" onClick={handleCreateSchedule} loading={savingSchedule}>
                <Plus className="h-4 w-4" /> Schedule Interview & Queue Reminders
              </Button>
            </CardContent>
          </Card>

          <Card className="lg:col-span-7">
            <CardHeader>
              <CardTitle>Scheduled Interviews ({schedules.length})</CardTitle>
              <CardDescription>Rescheduling or cancelling automatically syncs pending QStash reminders</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {schedules.length === 0 ? (
                <p className="text-sm text-slate-500">No upcoming interviews scheduled yet.</p>
              ) : (
                schedules.map((s) => (
                  <div key={s.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold">
                          {s.job_title} — {s.company_name}
                        </p>
                        <p className="text-slate-500 flex items-center gap-1 mt-0.5">
                          <Clock className="h-3.5 w-3.5" />
                          {s.interview_date} at {s.interview_time} ({s.timezone}) · {s.interview_type}
                        </p>
                      </div>
                      <Badge variant={scheduleStatusVariant(s.status)}>{s.status}</Badge>
                    </div>
                    {s.location_or_link && (
                      <p className="text-sky-500 truncate">{s.location_or_link}</p>
                    )}
                    {s.notes && <p className="text-slate-500">{s.notes}</p>}

                    {rescheduleTarget?.id === s.id && (
                      <div className="flex items-center gap-2 pt-2 flex-wrap">
                        <Input
                          type="date"
                          className="w-36 h-8"
                          value={reschedDate}
                          onChange={(e) => setReschedDate(e.target.value)}
                        />
                        <Input
                          type="time"
                          className="w-28 h-8"
                          value={reschedTime}
                          onChange={(e) => setReschedTime(e.target.value)}
                        />
                        <Button
                          size="sm"
                          onClick={() =>
                            handleScheduleUpdate(
                              s.id,
                              {
                                interviewDate: reschedDate || s.interview_date,
                                interviewTime: reschedTime || s.interview_time,
                                status: "Upcoming",
                              },
                              "Interview rescheduled & reminders updated"
                            )
                          }
                        >
                          Save Time
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setRescheduleTarget(null)}>
                          Cancel
                        </Button>
                      </div>
                    )}

                    <div className="flex items-center gap-2 pt-1 flex-wrap">
                      {s.status === "Upcoming" && (
                        <>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setRescheduleTarget(s);
                              setReschedDate(s.interview_date);
                              setReschedTime(s.interview_time);
                            }}
                          >
                            Reschedule
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              handleScheduleUpdate(s.id, { status: "Completed" }, "Marked interview Completed")
                            }
                          >
                            Mark Completed
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              handleScheduleUpdate(
                                s.id,
                                { status: "Cancelled" },
                                "Interview cancelled & reminders stopped"
                              )
                            }
                          >
                            Cancel Interview
                          </Button>
                        </>
                      )}
                      <Button size="sm" variant="ghost" onClick={() => handleDeleteSchedule(s.id)}>
                        <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* PRACTICE HISTORY */}
      {subTab === "history" && (
        <Card>
          <CardHeader>
            <CardTitle>Mock Interview History ({sessions.length})</CardTitle>
            <CardDescription>Resume paused mocks or review completed scorecards</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {sessions.length === 0 ? (
              <p className="text-sm text-slate-500">No mock sessions recorded yet.</p>
            ) : (
              sessions.map((sess) => (
                <div
                  key={sess.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sm">{sess.title}</span>
                      <Badge variant={sess.status === "completed" ? "emerald" : "amber"}>
                        {sess.status}
                      </Badge>
                      <Badge variant="slate">{sess.difficulty}</Badge>
                    </div>
                    <p className="text-slate-500 mt-0.5">
                      {sess.question_count} questions · {sess.mode} mode · Created{" "}
                      {sess.created_at.slice(0, 10)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {typeof sess.overall_score === "number" && (
                      <Badge variant={scoreVariant(sess.overall_score)}>{sess.overall_score}/100</Badge>
                    )}
                    {sess.status === "completed" && (
                      <a
                        href={`/api/interview/sessions/${sess.id}/report-pdf`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs hover:border-emerald-500"
                        title="Download PDF Report"
                      >
                        <Download className="h-3.5 w-3.5" /> PDF
                      </a>
                    )}
                    <Button size="sm" variant="secondary" onClick={() => handleOpenExistingSession(sess.id)}>
                      {sess.status === "completed" ? "View Report" : "Resume"}
                    </Button>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {/* SETTINGS & DATA PRIVACY */}
      {subTab === "settings" && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Automation & Notification Preferences</CardTitle>
              <CardDescription>Control auto-prepared interview kits, voice capture, and Telegram updates</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              {[
                ["auto_kit_on_discovery", "Auto-prepare kits for top discovered matches (score >= 70%)"],
                ["auto_kit_on_application", "Auto-prepare interview kit when an application is prepared/submitted"],
                ["auto_mock_recommendations", "Generate weak-skill targeted practice recommendations"],
                ["telegram_notifications_enabled", "Send Interview Coach reports & reminders to Telegram"],
                ["voice_enabled", "Enable Browser Voice Interview Mode when supported"],
                ["retain_audio_consent", "Allow storing voice session audio metadata (off = transcript only)"],
              ].map(([key, label]) => (
                <div key={key} className="flex items-center justify-between gap-4">
                  <span className="text-xs text-slate-700 dark:text-slate-300">{label}</span>
                  <Switch
                    checked={Boolean(settings[key as keyof InterviewSettingsRecord])}
                    disabled={savingSettings}
                    onCheckedChange={(checked) => handleSaveSettings({ [key]: checked })}
                  />
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Defaults & Data Control</CardTitle>
              <CardDescription>Manage default mock settings or delete your interview practice data</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 text-xs">
              <div>
                <label className="font-medium text-slate-500">Preferred Difficulty</label>
                <Select
                  value={settings.preferred_difficulty}
                  onChange={(e) =>
                    handleSaveSettings({ preferred_difficulty: e.target.value as InterviewDifficulty })
                  }
                >
                  <option value="Beginner">Beginner</option>
                  <option value="Intermediate">Intermediate</option>
                  <option value="Advanced">Advanced</option>
                  <option value="Expert">Expert</option>
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-medium text-slate-500">Default Questions</label>
                  <Input
                    type="number"
                    min={3}
                    max={adminConfig.max_question_count}
                    value={settings.default_question_count}
                    onChange={(e) =>
                      handleSaveSettings({ default_question_count: Number(e.target.value) || 10 })
                    }
                  />
                </div>
                <div>
                  <label className="font-medium text-slate-500">Default Duration (min)</label>
                  <Input
                    type="number"
                    min={10}
                    max={adminConfig.max_session_duration_minutes}
                    value={settings.preferred_duration_minutes}
                    onChange={(e) =>
                      handleSaveSettings({ preferred_duration_minutes: Number(e.target.value) || 30 })
                    }
                  />
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <p className="font-semibold text-rose-500">Delete Practice History & Kits</p>
                <p className="text-slate-500">
                  Permanently removes your mock interview sessions, evaluations, prep kits, and progress analytics. Calendar schedules remain untouched.
                </p>
                {!confirmClearHistory ? (
                  <Button size="sm" variant="danger" onClick={() => setConfirmClearHistory(true)}>
                    <Trash2 className="h-3.5 w-3.5" /> Clear Practice Data
                  </Button>
                ) : (
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="danger" onClick={handleClearHistory}>
                      Confirm Delete All Practice Data
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setConfirmClearHistory(false)}>
                      Cancel
                    </Button>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
