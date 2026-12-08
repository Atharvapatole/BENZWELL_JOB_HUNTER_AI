"use client";

import React, { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { UserCheck, Volume2 } from "lucide-react";
import { CoachAvatar } from "@/components/dashboard/coach-avatar";
import type {
  AvatarQualityMode,
  CoachGender,
  LiveInterviewState,
} from "@/types/database";

const LazyHumanAvatar3D = dynamic(() => import("@/components/3d/human-avatar-3d"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center bg-[#0D1628] text-xs text-slate-400">
      Loading 3D Human Interviewer...
    </div>
  ),
});

interface HumanAvatarStageProps {
  gender: CoachGender;
  coachName: string;
  roleTitle?: string;
  liveState?: LiveInterviewState;
  mouthOpenness?: number;
  mouthWide?: number;
  userMicLevel?: number;
  variant?: "stage" | "preview";
  quality?: AvatarQualityMode;
  prefer2d?: boolean;
  modelUrl?: string | null;
  providerLabel?: string;
  className?: string;
}

export function detectWebGLSupport(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const canvas = document.createElement("canvas");
    return Boolean(
      canvas.getContext("webgl2") ||
        canvas.getContext("webgl") ||
        canvas.getContext("experimental-webgl")
    );
  } catch {
    return false;
  }
}

function stateBadgeMeta(state: LiveInterviewState): {
  label: string;
  dotClass: string;
  ringClass: string;
} {
  switch (state) {
    case "COACH_SPEAKING":
      return {
        label: "Speaking",
        dotClass: "bg-emerald-400 animate-pulse",
        ringClass: "ring-2 ring-emerald-400/50 shadow-[0_0_36px_rgba(16,185,129,0.24)]",
      };
    case "FOLLOW_UP":
      return {
        label: "Follow-up Question",
        dotClass: "bg-sky-400 animate-pulse",
        ringClass: "ring-2 ring-sky-400/50",
      };
    case "USER_SPEAKING":
      return {
        label: "Listening to You",
        dotClass: "bg-teal-400 animate-ping",
        ringClass: "ring-2 ring-teal-400/45",
      };
    case "WAITING_FOR_USER":
      return {
        label: "Waiting for Your Response",
        dotClass: "bg-emerald-400",
        ringClass: "ring-1 ring-emerald-400/25",
      };
    case "TRANSCRIBING":
      return {
        label: "Transcribing Audio...",
        dotClass: "bg-amber-400 animate-pulse",
        ringClass: "ring-1 ring-amber-400/40",
      };
    case "AI_THINKING":
      return {
        label: "Evaluating & Thinking...",
        dotClass: "bg-sky-400 animate-pulse",
        ringClass: "ring-2 ring-sky-400/40",
      };
    case "INTERVIEW_COMPLETED":
      return {
        label: "Session Completed",
        dotClass: "bg-emerald-500",
        ringClass: "ring-1 ring-emerald-500/40",
      };
    case "ERROR":
      return {
        label: "Recovery Mode",
        dotClass: "bg-rose-400",
        ringClass: "ring-1 ring-rose-400/40",
      };
    default:
      return {
        label: "Ready",
        dotClass: "bg-emerald-400",
        ringClass: "ring-1 ring-slate-600/50",
      };
  }
}

/**
 * Renders the 3D Human Male / Female Interviewer inside Interview Coach setup & Live Room,
 * falling back cleanly to the animated 2D avatar only when WebGL is unavailable or 2D mode is forced.
 */
export function HumanAvatarStage({
  gender,
  coachName,
  roleTitle = "AI Interviewer",
  liveState = "READY",
  mouthOpenness = 0,
  mouthWide = 0.2,
  userMicLevel = 0,
  variant = "stage",
  quality = "balanced",
  prefer2d = false,
  modelUrl = null,
  providerLabel = "3D Human Interviewer",
  className = "",
}: HumanAvatarStageProps) {
  const [webglReady, setWebglReady] = useState(true);

  useEffect(() => {
    const supported = detectWebGLSupport();
    const t = window.setTimeout(() => setWebglReady(supported), 0);
    return () => window.clearTimeout(t);
  }, []);

  if (prefer2d || !webglReady) {
    return (
      <CoachAvatar
        gender={gender}
        coachName={coachName}
        roleTitle={roleTitle}
        liveState={liveState}
        mouthLevel={mouthOpenness}
        variant={variant}
        providerLabel={webglReady ? "2D Compatibility Mode" : "2D Fallback (No WebGL)"}
        className={className}
      />
    );
  }

  const badge = stateBadgeMeta(liveState);
  const heightCls = variant === "preview" ? "h-48" : "h-[360px] sm:h-[430px] lg:h-[480px]";
  const isSpeaking = liveState === "COACH_SPEAKING" || liveState === "FOLLOW_UP";

  return (
    <div
      className={`relative overflow-hidden rounded-2xl border border-slate-700/80 bg-[#0D1628] select-none transition-all duration-300 ${badge.ringClass} ${heightCls} ${className}`}
    >
      <LazyHumanAvatar3D
        gender={gender}
        liveState={liveState}
        mouthOpenness={mouthOpenness}
        mouthWide={mouthWide}
        userMicLevel={userMicLevel}
        quality={variant === "preview" ? "balanced" : quality}
        modelUrl={modelUrl}
        onWebglError={() => setWebglReady(false)}
      />

      {/* Top Overlay: State Pill & 3D Human Label */}
      <div className="pointer-events-none absolute top-3 left-3 right-3 flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-2 rounded-full bg-slate-950/75 border border-slate-700/80 px-3 py-1 text-xs font-medium text-slate-100 backdrop-blur-md">
          <span className={`h-2 w-2 rounded-full ${badge.dotClass}`} />
          <span>{badge.label}</span>
        </div>

        <div className="inline-flex items-center gap-1.5 rounded-full bg-slate-950/70 border border-slate-700/70 px-2.5 py-1 text-[11px] text-slate-200 backdrop-blur-md">
          <UserCheck className="h-3 w-3 text-emerald-400" />
          <span>{variant === "preview" ? `3D ${gender === "female" ? "Female" : "Male"}` : providerLabel}</span>
        </div>
      </div>

      {/* Bottom Overlay: Coach Name & Speech Audio Indicator */}
      <div className="pointer-events-none absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2">
        <div className="rounded-xl bg-slate-950/80 border border-slate-800 px-3 py-1.5 backdrop-blur-md">
          <p className="text-xs sm:text-sm font-semibold text-white">{coachName}</p>
          <p className="text-[11px] text-slate-400">
            {roleTitle} · {gender === "female" ? "Female" : "Male"} 3D Coach
          </p>
        </div>

        {isSpeaking && (
          <div className="flex items-center gap-1 rounded-full bg-emerald-500/20 border border-emerald-500/40 px-2.5 py-1 text-[11px] text-emerald-300">
            <Volume2 className="h-3.5 w-3.5" />
            <div className="flex items-end gap-0.5 h-3">
              {[0.5, 0.9, 0.65, 1.0, 0.55].map((scale, i) => (
                <span
                  key={i}
                  className="w-0.5 rounded-full bg-emerald-400 transition-all duration-75"
                  style={{ height: `${Math.max(25, Math.round((0.3 + mouthOpenness * 0.7) * scale * 100))}%` }}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
