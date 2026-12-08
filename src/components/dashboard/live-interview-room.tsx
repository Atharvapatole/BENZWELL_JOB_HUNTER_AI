"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileText,
  Info,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  PhoneOff,
  RotateCcw,
  Send,
  Settings,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Select, Textarea } from "@/components/ui/primitives";
import { HumanAvatarStage } from "@/components/3d/human-avatar-stage";
import { getCoachDisplayName } from "@/lib/interview/conversation";
import { getLanguageSpec, pickBestSpeechVoice } from "@/lib/interview/languages";
import { computeVisemeFromFrequencyBins } from "@/lib/interview/speech-driver";
import type {
  AvatarQualityMode,
  CoachGender,
  ConversationTurn,
  InterviewSessionRecord,
  LiveInterviewState,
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

interface LiveInterviewRoomProps {
  session: InterviewSessionRecord;
  adminConfig: SuperadminInterviewConfig;
  priorSessions: InterviewSessionRecord[];
  retainAudioConsent: boolean;
  onSessionUpdated: (session: InterviewSessionRecord) => void;
  onExit: () => void;
}

export function LiveInterviewRoom({
  session: initialSession,
  adminConfig,
  priorSessions,
  retainAudioConsent,
  onSessionUpdated,
  onExit,
}: LiveInterviewRoomProps) {
  const [session, setSession] = useState<InterviewSessionRecord>(initialSession);
  const [liveState, setLiveState] = useState<LiveInterviewState>(
    initialSession.status === "completed"
      ? "INTERVIEW_COMPLETED"
      : initialSession.live_state || "READY"
  );
  const [mouthLevel, setMouthLevel] = useState(0);
  const [mouthWide, setMouthWide] = useState(0.2);
  const [avatarQuality, setAvatarQuality] = useState<AvatarQualityMode>("balanced");
  const [prefer2d, setPrefer2d] = useState(false);
  const [showSidePanel, setShowSidePanel] = useState(true);
  const [showTextBox, setShowTextBox] = useState(false);
  const [showSettings, setShowSettings] = useState(false);

  const [draftAnswer, setDraftAnswer] = useState("");
  const [interimText, setInterimText] = useState("");
  const [transcriptConfidence, setTranscriptConfidence] = useState<number | null>(null);
  const [micActive, setMicActive] = useState(false);
  const [camActive, setCamActive] = useState(false);
  const [mutedCoach, setMutedCoach] = useState(false);
  const [voiceRate, setVoiceRate] = useState(adminConfig.voice_rate ?? 1.0);
  const [recordingConsentLocal, setRecordingConsentLocal] = useState(retainAudioConsent);
  const [recordedClips, setRecordedClips] = useState<Record<string, string>>({});

  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Strict concurrency & cleanup refs
  const inFlightTurnRef = useRef(false);
  const speechIdRef = useRef(0);
  const recognitionRef = useRef<SpeechRecLike | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const camStreamRef = useRef<MediaStream | null>(null);
  const camVideoRef = useRef<HTMLVideoElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const lipAnimRef = useRef<number | null>(null);
  const unmountedRef = useRef(false);

  const coachGender: CoachGender = (session.coach_gender || "female") as CoachGender;
  const languageCode = session.language || "en";
  const langSpec = useMemo(() => getLanguageSpec(languageCode), [languageCode]);
  const coachName = useMemo(
    () => getCoachDisplayName(languageCode, coachGender),
    [languageCode, coachGender]
  );

  const history = useMemo(
    () => (Array.isArray(session.conversation_history) ? session.conversation_history : []) as ConversationTurn[],
    [session.conversation_history]
  );

  const latestCoachTurn = useMemo(
    () => [...history].reverse().find((t) => t.role === "coach") || null,
    [history]
  );

  // Clean up ALL hardware & audio resources cleanly
  const stopAllSpeech = useCallback(() => {
    speechIdRef.current += 1;
    if (lipAnimRef.current !== null) {
      window.cancelAnimationFrame(lipAnimRef.current);
      lipAnimRef.current = null;
    }
    setMouthLevel(0);

    try {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // ignore
    }

    if (audioElRef.current) {
      try {
        audioElRef.current.pause();
        audioElRef.current.src = "";
      } catch {
        // ignore
      }
      audioElRef.current = null;
    }
  }, []);

  const stopMicrophone = useCallback(() => {
    try {
      recognitionRef.current?.abort();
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

    if (micStreamRef.current) {
      for (const track of micStreamRef.current.getTracks()) {
        track.stop();
      }
      micStreamRef.current = null;
    }
    setMicActive(false);
    setInterimText("");
  }, []);

  const stopCamera = useCallback(() => {
    if (camStreamRef.current) {
      for (const track of camStreamRef.current.getTracks()) {
        track.stop();
      }
      camStreamRef.current = null;
    }
    if (camVideoRef.current) {
      camVideoRef.current.srcObject = null;
    }
    setCamActive(false);
  }, []);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      stopAllSpeech();
      stopMicrophone();
      stopCamera();
      try {
        audioCtxRef.current?.close();
      } catch {
        // ignore
      }
    };
  }, [stopAllSpeech, stopCamera, stopMicrophone]);

  // Elapsed meeting timer (paused if completed or error)
  useEffect(() => {
    if (liveState === "INTERVIEW_COMPLETED") return;
    const t = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(t);
  }, [liveState]);

  /**
   * Speaks coach utterance via Superadmin server TTS OR browser Web Speech Synthesis,
   * while strictly keeping mic muted so the coach never talks over herself.
   */
  const speakCoachUtterance = useCallback(
    async (text: string, stateWhenSpeaking: LiveInterviewState = "COACH_SPEAKING") => {
      if (!text.trim() || mutedCoach || !adminConfig.voice_enabled) {
        setLiveState("WAITING_FOR_USER");
        return;
      }

      stopMicrophone();
      stopAllSpeech();

      const mySpeechId = ++speechIdRef.current;
      setLiveState(stateWhenSpeaking);

      const finishSpeaking = () => {
        if (unmountedRef.current || speechIdRef.current !== mySpeechId) return;
        if (lipAnimRef.current !== null) {
          window.cancelAnimationFrame(lipAnimRef.current);
          lipAnimRef.current = null;
        }
        setMouthLevel(0);
        setMouthWide(0);
        setLiveState((prev) =>
          prev === "INTERVIEW_COMPLETED" ? "INTERVIEW_COMPLETED" : "WAITING_FOR_USER"
        );
      };

      // Try server TTS first if configured beyond browser_speech
      if (adminConfig.tts_provider && adminConfig.tts_provider !== "browser_speech") {
        try {
          const ttsRes = await fetch("/api/interview/tts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              text,
              language: languageCode,
              coachGender,
              rate: voiceRate,
            }),
          });

          if (speechIdRef.current !== mySpeechId) return;

          const contentType = ttsRes.headers.get("content-type") || "";
          if (ttsRes.ok && contentType.startsWith("audio/")) {
            const blob = await ttsRes.blob();
            const url = URL.createObjectURL(blob);
            const audio = new Audio(url);
            audioElRef.current = audio;

            // Real audio amplitude analysis for lip sync
            try {
              const AudioCtx =
                window.AudioContext ||
                (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
              const ctx = audioCtxRef.current || new AudioCtx();
              audioCtxRef.current = ctx;
              const src = ctx.createMediaElementSource(audio);
              const analyser = ctx.createAnalyser();
              analyser.fftSize = 64;
              src.connect(analyser);
              analyser.connect(ctx.destination);
              const bins = new Uint8Array(analyser.frequencyBinCount);

              const updateFromAnalyser = () => {
                if (speechIdRef.current !== mySpeechId || audio.paused || audio.ended) return;
                analyser.getByteFrequencyData(bins);
                const v = computeVisemeFromFrequencyBins(bins);
                setMouthLevel(v.openness);
                setMouthWide(v.wide);
                lipAnimRef.current = window.requestAnimationFrame(updateFromAnalyser);
              };
              lipAnimRef.current = window.requestAnimationFrame(updateFromAnalyser);
            } catch {
              // Fallback smooth envelope if WebAudio restricted
              const pulse = () => {
                if (speechIdRef.current !== mySpeechId) return;
                setMouthLevel(0.35 + Math.abs(Math.sin(performance.now() * 0.014)) * 0.55);
                lipAnimRef.current = window.requestAnimationFrame(pulse);
              };
              lipAnimRef.current = window.requestAnimationFrame(pulse);
            }

            audio.onended = () => {
              URL.revokeObjectURL(url);
              finishSpeaking();
            };
            audio.onerror = () => {
              URL.revokeObjectURL(url);
              finishSpeaking();
            };
            await audio.play();
            return;
          } else {
            const info = await ttsRes.json().catch(() => null);
            if (info?.fallbackReason) setFallbackNotice(String(info.fallbackReason));
          }
        } catch {
          setFallbackNotice("External TTS unavailable; using browser SpeechSynthesis.");
        }
      }

      // Free Browser Web Speech API with language + gender matching
      if (typeof window === "undefined" || !("speechSynthesis" in window)) {
        setFallbackNotice("Text-to-speech unavailable in this browser; read captions below.");
        setLiveState("WAITING_FOR_USER");
        return;
      }

      const synth = window.speechSynthesis;
      const voices = synth.getVoices();
      const picked = pickBestSpeechVoice(voices, languageCode, coachGender);

      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = langSpec.bcp47;
      if (picked.voice) utter.voice = picked.voice;
      utter.rate = voiceRate;
      utter.pitch = picked.recommendedPitch;

      let lastBoundaryMs = performance.now();
      utter.onboundary = () => {
        lastBoundaryMs = performance.now();
        setMouthLevel(0.85);
      };

      const animateSpeechEnvelope = () => {
        if (speechIdRef.current !== mySpeechId || !synth.speaking) return;
        const sinceBoundary = performance.now() - lastBoundaryMs;
        const syllable =
          sinceBoundary < 180
            ? 0.72 + Math.sin(performance.now() * 0.025) * 0.25
            : 0.35 + Math.abs(Math.sin(performance.now() * 0.015)) * 0.45;
        setMouthLevel(Math.max(0.15, Math.min(1, syllable)));
        setMouthWide(Math.max(0.1, Math.min(0.85, 0.35 + Math.cos(performance.now() * 0.017) * 0.35)));
        lipAnimRef.current = window.requestAnimationFrame(animateSpeechEnvelope);
      };

      utter.onstart = () => {
        if (speechIdRef.current !== mySpeechId) return;
        lipAnimRef.current = window.requestAnimationFrame(animateSpeechEnvelope);
      };
      utter.onend = finishSpeaking;
      utter.onerror = () => {
        if (speechIdRef.current === mySpeechId) {
          finishSpeaking();
        }
      };

      synth.speak(utter);
    },
    [
      adminConfig.tts_provider,
      adminConfig.voice_enabled,
      coachGender,
      langSpec.bcp47,
      languageCode,
      mutedCoach,
      stopAllSpeech,
      stopMicrophone,
      voiceRate,
    ]
  );

  // Automatically speak opening turn when entering Live Interview Room
  const spokenInitialRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      session.status !== "completed" &&
      latestCoachTurn &&
      spokenInitialRef.current !== latestCoachTurn.id
    ) {
      spokenInitialRef.current = latestCoachTurn.id;
      const timer = window.setTimeout(() => {
        speakCoachUtterance(
          latestCoachTurn.text,
          latestCoachTurn.isFollowUp ? "FOLLOW_UP" : "COACH_SPEAKING"
        );
      }, 250);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [latestCoachTurn, session.status, speakCoachUtterance]);

  const startMicrophone = useCallback(async () => {
    setStatusError(null);
    stopAllSpeech();

    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecLike;
      webkitSpeechRecognition?: new () => SpeechRecLike;
    };
    const RecCtor = w.SpeechRecognition || w.webkitSpeechRecognition;

    let stream: MediaStream | null = null;
    try {
      if (navigator.mediaDevices?.getUserMedia) {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        micStreamRef.current = stream;
      }
    } catch {
      setStatusError(
        "Microphone access was denied. Enable mic permission in browser settings or type your answer in Text Fallback below."
      );
      setShowTextBox(true);
      return;
    }

    // Optional MediaRecorder for Whisper STT OR consented audio replay
    const useWhisperStt =
      adminConfig.stt_provider && adminConfig.stt_provider !== "browser_speech";
    if (stream && typeof MediaRecorder !== "undefined" && (useWhisperStt || recordingConsentLocal)) {
      audioChunksRef.current = [];
      const rec = new MediaRecorder(stream);
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      rec.start();
      mediaRecorderRef.current = rec;
    }

    setMicActive(true);
    setLiveState("USER_SPEAKING");

    if (RecCtor) {
      const recognition = new RecCtor();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = langSpec.bcp47;
      recognitionRef.current = recognition;

      recognition.onresult = (event: SpeechRecEvent) => {
        let finalStr = "";
        let interimStr = "";
        let conf = 0;
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const res = event.results[i];
          const alt = res[0];
          if (!alt) continue;
          if (res.isFinal) {
            finalStr += `${alt.transcript} `;
            if (typeof alt.confidence === "number") conf = alt.confidence;
          } else {
            interimStr += alt.transcript;
          }
        }
        setInterimText(interimStr);
        if (finalStr.trim()) {
          setDraftAnswer((prev) => `${prev ? `${prev.trim()} ` : ""}${finalStr.trim()}`);
          if (conf > 0) setTranscriptConfidence(Number(conf.toFixed(2)));
        }
      };

      recognition.onerror = (ev) => {
        if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
          setStatusError("Microphone permission blocked. Use Text Answer mode cleanly.");
          setShowTextBox(true);
        } else if (ev.error !== "aborted") {
          setFallbackNotice(`Speech recognition hiccup (${ev.error || "network"}); edit your transcript before sending.`);
        }
      };

      recognition.onend = () => {
        setInterimText("");
        setMicActive(false);
      };

      try {
        recognition.start();
      } catch {
        setFallbackNotice("Could not start SpeechRecognition; edit or type your response below.");
        setShowTextBox(true);
      }
    } else if (!useWhisperStt) {
      setShowTextBox(true);
      setFallbackNotice("Browser SpeechRecognition unsupported here; type your answer below cleanly.");
    }
  }, [adminConfig.stt_provider, langSpec.bcp47, recordingConsentLocal, stopAllSpeech]);

  const finishMicAndTranscribeIfNeeded = useCallback(async () => {
    const rec = mediaRecorderRef.current;
    const useWhisper = adminConfig.stt_provider && adminConfig.stt_provider !== "browser_speech";

    if (rec && rec.state !== "inactive") {
      setLiveState("TRANSCRIBING");
      await new Promise<void>((resolve) => {
        rec.onstop = () => resolve();
        rec.stop();
      });

      const blob = new Blob(audioChunksRef.current, { type: "audio/webm" });
      if (recordingConsentLocal && blob.size > 0) {
        const clipUrl = URL.createObjectURL(blob);
        setRecordedClips((prev) => ({
          ...prev,
          [`turn-${history.length}`]: clipUrl,
        }));
      }

      if (useWhisper && blob.size > 500) {
        try {
          const fd = new FormData();
          fd.append("audio", blob, "answer.webm");
          fd.append("language", languageCode);
          const sttRes = await fetch("/api/interview/stt", { method: "POST", body: fd });
          if (sttRes.ok) {
            const sttJson = await sttRes.json();
            if (sttJson.transcript) {
              setDraftAnswer((prev) => prev || sttJson.transcript);
            }
          }
        } catch {
          // Non-fatal: keep browser transcript/text
        }
      }
    }
    stopMicrophone();
    setLiveState("WAITING_FOR_USER");
  }, [adminConfig.stt_provider, history.length, languageCode, recordingConsentLocal, stopMicrophone]);

  const toggleCamera = useCallback(async () => {
    if (camActive) {
      stopCamera();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      camStreamRef.current = stream;
      setCamActive(true);
      window.setTimeout(() => {
        if (camVideoRef.current) {
          camVideoRef.current.srcObject = stream;
        }
      }, 60);
    } catch {
      toast.error("Camera permission unavailable — voice-only interview continues normally.");
    }
  }, [camActive, stopCamera]);

  const handleSendAnswer = useCallback(async () => {
    if (inFlightTurnRef.current || submitting) return;
    const text = `${draftAnswer} ${interimText}`.replace(/\s+/g, " ").trim();
    if (!text) {
      toast.error("Speak or type your response before sending.");
      return;
    }

    inFlightTurnRef.current = true;
    setSubmitting(true);
    setStatusError(null);
    stopAllSpeech();
    if (micActive) {
      await finishMicAndTranscribeIfNeeded();
    }
    setLiveState("AI_THINKING");

    try {
      const res = await fetch(`/api/interview/sessions/${session.id}/turn`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          answerText: text,
          answerMode: micActive || transcriptConfidence !== null ? "voice" : "text",
          transcriptConfidence,
          retainAudioConsent: recordingConsentLocal,
          elapsedMinutes: Number((elapsedSeconds / 60).toFixed(2)),
          turnIdempotencyKey: `${session.id}-${history.length}-${text.slice(0, 24)}`,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusError(json.error || "Could not process interview turn.");
        setLiveState("ERROR");
        return;
      }

      setDraftAnswer("");
      setInterimText("");
      setTranscriptConfidence(null);

      if (json.providerError) {
        setFallbackNotice(
          `AI provider fallback active (${json.providerError}). Switched gracefully to continue interview.`
        );
      }

      if (json.session) {
        setSession(json.session);
        onSessionUpdated(json.session);
      }

      if (json.completed) {
        setLiveState("INTERVIEW_COMPLETED");
        if (json.coachTurn?.text) {
          spokenInitialRef.current = json.coachTurn.id;
          speakCoachUtterance(json.coachTurn.text, "COACH_SPEAKING").then(() => {
            setLiveState("INTERVIEW_COMPLETED");
          });
        }
      } else if (json.coachTurn?.text) {
        spokenInitialRef.current = json.coachTurn.id;
        await speakCoachUtterance(
          json.coachTurn.text,
          json.coachTurn.isFollowUp ? "FOLLOW_UP" : "COACH_SPEAKING"
        );
      } else {
        setLiveState("WAITING_FOR_USER");
      }
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : "Network connection dropped.");
      setLiveState("ERROR");
    } finally {
      setSubmitting(false);
      inFlightTurnRef.current = false;
    }
  }, [
    draftAnswer,
    elapsedSeconds,
    finishMicAndTranscribeIfNeeded,
    history.length,
    interimText,
    micActive,
    onSessionUpdated,
    recordingConsentLocal,
    session.id,
    speakCoachUtterance,
    stopAllSpeech,
    submitting,
    transcriptConfidence,
  ]);

  const handleEndInterview = useCallback(async () => {
    stopAllSpeech();
    stopMicrophone();
    stopCamera();
    setSubmitting(true);
    try {
      const res = await fetch(`/api/interview/sessions/${session.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "complete" }),
      });
      const json = await res.json();
      if (res.ok && json.session) {
        setSession(json.session);
        onSessionUpdated(json.session);
        setLiveState("INTERVIEW_COMPLETED");
        toast.success("Interview finished — detailed performance report ready.");
      } else {
        onExit();
      }
    } finally {
      setSubmitting(false);
    }
  }, [onExit, onSessionUpdated, session.id, stopAllSpeech, stopCamera, stopMicrophone]);

  const summary = (session.report_summary || {}) as Record<string, unknown>;
  const completedComparison = useMemo(
    () => priorSessions.filter((s) => s.status === "completed" && s.id !== session.id).slice(0, 4),
    [priorSessions, session.id]
  );

  // COMPLETED REPORT SCREEN
  if (session.status === "completed" || liveState === "INTERVIEW_COMPLETED") {
    const scoreCards = [
      ["Overall Score", session.overall_score ?? 0],
      ["Communication", session.communication_score ?? 0],
      ["Technical Knowledge", session.technical_score ?? 0],
      ["Confidence & Clarity", Number(summary.confidence_clarity_score ?? 0)],
      ["Relevance", Number(summary.relevance_score ?? 0)],
      ["Problem Solving", Number(summary.problem_solving_score ?? 0)],
    ] as const;

    return (
      <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-950 text-slate-100 p-4 sm:p-8">
        <div className="mx-auto max-w-5xl space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
            <div>
              <Badge variant="emerald">Interview Completed</Badge>
              <h2 className="text-2xl font-bold mt-2">{session.title}</h2>
              <p className="text-xs text-slate-400 mt-1">
                Coach: {coachName} ({coachGender}) · Language: {langSpec.label} ({langSpec.nativeLabel}) · Duration:{" "}
                {Math.max(1, Math.round(elapsedSeconds / 60))} min
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <a
                href={`/api/interview/sessions/${session.id}/report-pdf`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 transition"
              >
                <Download className="h-4 w-4" /> Download Report PDF
              </a>
              <Button variant="secondary" onClick={onExit}>
                Return to Interview Coach
              </Button>
            </div>
          </div>

          {Boolean(summary.insufficient_answers_note) && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-200 flex items-center gap-2">
              <Info className="h-4 w-4 shrink-0" />
              {String(summary.insufficient_answers_note)}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {scoreCards.map(([label, score]) => (
              <div
                key={label}
                className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 text-center"
              >
                <p className="text-[11px] text-slate-400">{label}</p>
                <p className="text-2xl font-bold text-emerald-400 mt-1">{score}/100</p>
              </div>
            ))}
          </div>

          {Boolean(summary.overall_summary) && (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 text-sm text-slate-200">
              {String(summary.overall_summary)}
            </div>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-2 text-xs">
              <h3 className="text-sm font-semibold text-emerald-400 flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4" /> Strengths
              </h3>
              <ul className="list-disc pl-4 space-y-1 text-slate-300">
                {(Array.isArray(summary.strengths) ? (summary.strengths as string[]) : []).map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-2 text-xs">
              <h3 className="text-sm font-semibold text-amber-400 flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4" /> Weaknesses & Gaps
              </h3>
              <ul className="list-disc pl-4 space-y-1 text-slate-300">
                {(Array.isArray(summary.weaknesses) ? (summary.weaknesses as string[]) : []).map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2 text-xs">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-2">
              <h3 className="text-sm font-semibold text-emerald-400">Questions Answered Well</h3>
              {(Array.isArray(summary.questions_well_answered)
                ? (summary.questions_well_answered as Array<{ question: string; score: number }>)
                : []
              ).map((q, i) => (
                <div key={i} className="rounded-xl border border-slate-800 p-2.5 flex justify-between gap-2">
                  <span>{q.question}</span>
                  <Badge variant="emerald">{q.score}/100</Badge>
                </div>
              ))}
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-2">
              <h3 className="text-sm font-semibold text-amber-400">Questions Requiring Improvement</h3>
              {(Array.isArray(summary.questions_needing_improvement)
                ? (summary.questions_needing_improvement as Array<{ question: string; score: number; missingPoints?: string[] }>)
                : []
              ).map((q, i) => (
                <div key={i} className="rounded-xl border border-slate-800 p-2.5 space-y-1">
                  <div className="flex justify-between gap-2">
                    <span className="font-medium">{q.question}</span>
                    <Badge variant="amber">{q.score}/100</Badge>
                  </div>
                  {q.missingPoints?.length ? (
                    <p className="text-slate-400">Missing: {q.missingPoints.join("; ")}</p>
                  ) : null}
                </div>
              ))}
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2 text-xs">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-2">
              <h3 className="text-sm font-semibold text-sky-400">Suggested Stronger Answers</h3>
              {(Array.isArray(summary.suggested_better_answers)
                ? (summary.suggested_better_answers as Array<{ question: string; suggestedAnswer: string }>)
                : []
              ).map((item, i) => (
                <div key={i} className="rounded-xl border border-slate-800 p-3 space-y-1">
                  <p className="font-semibold text-slate-200">{item.question}</p>
                  <p className="text-slate-400">{item.suggestedAnswer}</p>
                </div>
              ))}
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3">
              <h3 className="text-sm font-semibold text-emerald-400">Personalized Practice Plan</h3>
              <ul className="list-disc pl-4 space-y-1 text-slate-300">
                {(Array.isArray(summary.practice_plan) ? (summary.practice_plan as string[]) : []).map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>

              {completedComparison.length > 0 && (
                <div className="pt-3 border-t border-slate-800 space-y-1.5">
                  <p className="font-semibold text-slate-200">Compare With Previous Interviews</p>
                  {completedComparison.map((prev) => (
                    <div key={prev.id} className="flex justify-between text-slate-400">
                      <span className="truncate">{prev.title} ({prev.created_at.slice(0, 10)})</span>
                      <span className="font-semibold text-slate-200">{prev.overall_score ?? 0}/100</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Full Transcript + Optional Consented Audio Replay */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3 text-xs">
            <h3 className="text-sm font-semibold flex items-center gap-1.5">
              <FileText className="h-4 w-4 text-emerald-400" /> Full Interview Transcript
            </h3>
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {history.map((turn, idx) => (
                <div
                  key={turn.id}
                  className={`rounded-xl p-3 ${
                    turn.role === "coach"
                      ? "bg-slate-800/70 border border-slate-700/60"
                      : "bg-emerald-950/40 border border-emerald-800/40"
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-semibold">
                      {turn.role === "coach" ? coachName : "You"} · {turn.stage}
                    </span>
                    {typeof turn.rubricScore === "number" && (
                      <Badge variant="emerald">{turn.rubricScore}/100</Badge>
                    )}
                  </div>
                  <p className="text-slate-200">{turn.text}</p>
                  {recordedClips[`turn-${idx}`] && (
                    <audio controls src={recordedClips[`turn-${idx}`]} className="mt-2 h-8 w-full" />
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  const totalSecTarget = (session.duration_minutes || 15) * 60;
  const remainingSec = Math.max(0, totalSecTarget - elapsedSeconds);
  const formatClock = (sec: number) =>
    `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-950 text-slate-100">
      {/* Top Meeting Header */}
      <header className="flex items-center justify-between border-b border-slate-800/90 bg-slate-950/95 px-4 py-2.5">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-2.5 w-2.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold truncate">{session.title}</h2>
            <p className="text-[11px] text-slate-400 truncate">
              {langSpec.label} ({langSpec.nativeLabel}) · {session.experience_level || "Intermediate"} ·{" "}
              {session.setup_difficulty || "Medium"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {recordingConsentLocal && micActive && (
            <Badge variant="rose">REC (Consented)</Badge>
          )}
          <Badge variant="blue">
            Q{session.current_question_number || 0}/{session.question_count || 6} ·{" "}
            {session.interview_stage || "greeting"}
          </Badge>
          <span className="hidden sm:inline font-mono text-xs text-slate-300 bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1">
            {formatClock(elapsedSeconds)} / {formatClock(totalSecTarget)} ({formatClock(remainingSec)} left)
          </span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setShowSidePanel((v) => !v)}
            title="Toggle Transcript & Progress Panel"
          >
            {showSidePanel ? <PanelRightClose className="h-4 w-4" /> : <PanelRightOpen className="h-4 w-4" />}
          </Button>
        </div>
      </header>

      {/* Main Video Stage + Expandable Side Panel */}
      <div className="flex-1 flex overflow-hidden">
        <div className="flex-1 flex flex-col justify-between p-4 sm:p-6 overflow-y-auto gap-4 relative">
          {statusError && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200 flex items-center justify-between gap-2">
              <span>{statusError}</span>
              <button onClick={() => setStatusError(null)} className="underline">Dismiss</button>
            </div>
          )}
          {fallbackNotice && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs text-amber-200 flex items-center justify-between gap-2">
              <span>{fallbackNotice}</span>
              <button onClick={() => setFallbackNotice(null)} className="underline">OK</button>
            </div>
          )}

          {/* 3D Human Interviewer Stage (Distinct Male & Female Models + Auto 2D Fallback) */}
          <div className="relative mx-auto w-full max-w-4xl">
            <HumanAvatarStage
              gender={coachGender}
              coachName={coachName}
              roleTitle={`${session.setup_interview_type || "AI"} Interviewer`}
              liveState={liveState}
              mouthOpenness={mouthLevel}
              mouthWide={mouthWide}
              variant="stage"
              quality={avatarQuality}
              prefer2d={prefer2d}
              providerLabel={
                adminConfig.tts_provider && adminConfig.tts_provider !== "browser_speech"
                  ? `3D Human · ${adminConfig.tts_provider}`
                  : "3D Human · Live Voice & Lip-Sync"
              }
            />

            {/* Optional Self-View Camera PiP (only when user explicitly enables camera) */}
            {camActive && (
              <div className="absolute bottom-14 right-3 w-36 sm:w-44 overflow-hidden rounded-xl border border-slate-700 bg-black shadow-xl">
                <video
                  ref={camVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className="w-full h-24 sm:h-28 object-cover -scale-x-100"
                />
                <span className="absolute bottom-1 left-2 text-[10px] bg-black/70 px-1.5 rounded text-slate-200">
                  You (Preview)
                </span>
              </div>
            )}
          </div>

          {/* Live Captions */}
          <div className="mx-auto w-full max-w-4xl rounded-2xl border border-slate-800 bg-slate-900/90 p-4 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Live Captions — {coachName}</span>
              <span>
                {liveState === "AI_THINKING"
                  ? "Thinking of next conversational follow-up..."
                  : liveState === "COACH_SPEAKING" || liveState === "FOLLOW_UP"
                    ? "Speaking..."
                    : liveState === "USER_SPEAKING"
                      ? "Listening to your answer..."
                      : "Your turn to respond"}
              </span>
            </div>
            <p className="text-sm sm:text-base font-medium text-slate-100 leading-relaxed">
              {latestCoachTurn?.text || "Preparing interview greeting..."}
            </p>
          </div>

          {/* Recognized Transcript & Text Answer Box */}
          {(showTextBox || micActive || draftAnswer || interimText) && (
            <div className="mx-auto w-full max-w-4xl rounded-2xl border border-slate-800 bg-slate-900/80 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Your Response (review/edit transcript before sending)</span>
                {interimText && <span className="text-emerald-400 italic">Listening: {interimText}</span>}
              </div>
              <Textarea
                rows={3}
                value={draftAnswer}
                onChange={(e) => setDraftAnswer(e.target.value)}
                placeholder={`Speak with your microphone or type your response in ${langSpec.label}...`}
                className="bg-slate-950 border-slate-700 text-slate-100"
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-400">
                  {draftAnswer.trim() ? `${draftAnswer.trim().split(/\s+/).length} words` : "Ready"}
                </span>
                <Button
                  size="sm"
                  onClick={handleSendAnswer}
                  loading={submitting}
                  disabled={submitting || liveState === "AI_THINKING"}
                >
                  <Send className="h-3.5 w-3.5" /> Send Answer
                </Button>
              </div>
            </div>
          )}

          {showSettings && (
            <div className="mx-auto w-full max-w-4xl rounded-2xl border border-slate-800 bg-slate-900 p-4 grid gap-3 sm:grid-cols-3 text-xs">
              <div>
                <label className="text-slate-400 block mb-1">Coach Speech Speed ({voiceRate.toFixed(2)}x)</label>
                <input
                  type="range"
                  min={0.75}
                  max={1.35}
                  step={0.05}
                  value={voiceRate}
                  onChange={(e) => setVoiceRate(Number(e.target.value))}
                  className="w-full"
                />
              </div>
              <label className="flex items-center gap-2 text-slate-300">
                <input
                  type="checkbox"
                  checked={mutedCoach}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setMutedCoach(next);
                    if (next) stopAllSpeech();
                  }}
                />
                Mute Coach Voice (Captions Only)
              </label>
              <label className="flex items-center gap-2 text-slate-300">
                <input
                  type="checkbox"
                  checked={recordingConsentLocal}
                  onChange={(e) => setRecordingConsentLocal(e.target.checked)}
                />
                Consent to retain local audio replay
              </label>
              <div>
                <label className="text-slate-400 block mb-1">3D Human Render Mode</label>
                <Select
                  className="h-8 bg-slate-950 border-slate-700 text-slate-100 text-xs"
                  value={prefer2d ? "2d" : avatarQuality}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === "2d") {
                      setPrefer2d(true);
                    } else {
                      setPrefer2d(false);
                      setAvatarQuality(v as AvatarQualityMode);
                    }
                  }}
                >
                  <option value="high">3D Human High</option>
                  <option value="balanced">3D Human Balanced</option>
                  <option value="performance">3D Human Eco</option>
                  <option value="2d">2D Fallback Mode</option>
                </Select>
              </div>
            </div>
          )}
        </div>

        {/* Expandable Transcript & Progress Side Panel */}
        {showSidePanel && (
          <aside className="hidden lg:flex w-80 xl:w-96 flex-col border-l border-slate-800 bg-slate-900/60 p-4 space-y-4 overflow-y-auto">
            <div className="space-y-2 border-b border-slate-800 pb-3 text-xs">
              <div className="flex justify-between font-semibold">
                <span>Interview Progress</span>
                <span>{session.current_question_number || 0} / {session.question_count || 6}</span>
              </div>
              <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-all"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round(((session.current_question_number || 0) / Math.max(1, session.question_count || 6)) * 100)
                    )}%`,
                  }}
                />
              </div>
              <p className="text-[11px] text-slate-400">
                Stage: <strong className="text-slate-200 uppercase">{session.interview_stage || "greeting"}</strong> ·
                Type: {session.setup_interview_type || "General"}
              </p>
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto text-xs">
              <p className="font-semibold text-slate-300">Conversation History</p>
              {history.map((turn) => (
                <div
                  key={turn.id}
                  className={`rounded-xl p-2.5 ${
                    turn.role === "coach"
                      ? "bg-slate-800/80 border border-slate-700/60"
                      : "bg-emerald-950/40 border border-emerald-800/50"
                  }`}
                >
                  <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                    <span>{turn.role === "coach" ? coachName : "You"}</span>
                    <span>{turn.isFollowUp ? "Follow-up" : turn.stage}</span>
                  </div>
                  <p className="text-slate-200">{turn.text}</p>
                </div>
              ))}
            </div>
          </aside>
        )}
      </div>

      {/* Bottom Meeting Controls Bar */}
      <footer className="border-t border-slate-800 bg-slate-950 px-4 py-3">
        <div className="mx-auto max-w-4xl flex flex-wrap items-center justify-center gap-2 sm:gap-3">
          {!micActive ? (
            <Button
              size="sm"
              onClick={startMicrophone}
              disabled={submitting || liveState === "AI_THINKING"}
            >
              <Mic className="h-4 w-4" /> Speak Answer
            </Button>
          ) : (
            <Button size="sm" variant="danger" onClick={finishMicAndTranscribeIfNeeded}>
              <MicOff className="h-4 w-4" /> Stop Mic
            </Button>
          )}

          <Button size="sm" variant="secondary" onClick={toggleCamera}>
            {camActive ? <Video className="h-4 w-4 text-emerald-400" /> : <VideoOff className="h-4 w-4" />}
            <span className="hidden sm:inline">{camActive ? "Cam On" : "Cam Off"}</span>
          </Button>

          <Button
            size="sm"
            variant="secondary"
            onClick={() => setShowTextBox((v) => !v)}
          >
            <MessageSquare className="h-4 w-4" />
            <span className="hidden sm:inline">Text Answer</span>
          </Button>

          <Button
            size="sm"
            variant="secondary"
            disabled={!latestCoachTurn}
            onClick={() =>
              latestCoachTurn &&
              speakCoachUtterance(
                latestCoachTurn.text,
                latestCoachTurn.isFollowUp ? "FOLLOW_UP" : "COACH_SPEAKING"
              )
            }
          >
            <RotateCcw className="h-4 w-4" />
            <span className="hidden sm:inline">Replay</span>
          </Button>

          {liveState === "COACH_SPEAKING" || liveState === "FOLLOW_UP" ? (
            <Button size="sm" variant="secondary" onClick={stopAllSpeech}>
              <Pause className="h-4 w-4" /> Stop Speech
            </Button>
          ) : (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setMutedCoach((m) => !m)}
              title="Mute / Unmute Coach Audio"
            >
              {mutedCoach ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </Button>
          )}

          <Button size="sm" variant="secondary" onClick={() => setShowSettings((s) => !s)}>
            <Settings className="h-4 w-4" />
          </Button>

          <Button
            size="sm"
            variant="danger"
            onClick={handleEndInterview}
            disabled={submitting}
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <PhoneOff className="h-4 w-4" />}
            End Interview
          </Button>
        </div>
      </footer>
    </div>
  );
}
