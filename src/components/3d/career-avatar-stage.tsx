"use client";

import React, { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { Sparkles, Volume2 } from "lucide-react";
import { CoachAvatar } from "@/components/dashboard/coach-avatar";
import type {
  AvatarQualityMode,
  CareerAgentState,
  CoachGender,
  LiveInterviewState,
} from "@/types/database";

const LazyCareerAvatar3D = dynamic(() => import("@/components/3d/career-avatar-3d"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center bg-[#060C1D] text-xs text-slate-400">
      Initializing 3D Neural Companion...
    </div>
  ),
});

interface CareerAvatarStageProps {
  agentState: CareerAgentState;
  gender: CoachGender;
  coachName: string;
  roleTitle?: string;
  mouthOpenness: number;
  mouthWide?: number;
  userMicLevel?: number;
  quality?: AvatarQualityMode;
  prefer2d?: boolean;
  modelUrl?: string | null;
  heightClassName?: string;
  className?: string;
}

function mapAgentStateTo2DState(state: CareerAgentState): LiveInterviewState {
  switch (state) {
    case "SPEAKING":
      return "COACH_SPEAKING";
    case "LISTENING":
      return "USER_SPEAKING";
    case "THINKING":
      return "AI_THINKING";
    case "SUCCESS":
      return "INTERVIEW_COMPLETED";
    case "ERROR":
      return "ERROR";
    default:
      return "WAITING_FOR_USER";
  }
}

function stateLabelAndStyle(state: CareerAgentState): {
  label: string;
  dot: string;
  glow: string;
} {
  switch (state) {
    case "SPEAKING":
      return {
        label: "Speaking",
        dot: "bg-sky-400 animate-pulse",
        glow: "ring-2 ring-sky-400/50 shadow-[0_0_45px_rgba(56,189,248,0.22)]",
      };
    case "LISTENING":
      return {
        label: "Listening...",
        dot: "bg-emerald-400 animate-ping",
        glow: "ring-2 ring-emerald-400/50 shadow-[0_0_45px_rgba(16,185,129,0.22)]",
      };
    case "THINKING":
      return {
        label: "Analyzing Career Data...",
        dot: "bg-violet-400 animate-pulse",
        glow: "ring-2 ring-violet-400/50 shadow-[0_0_40px_rgba(139,92,246,0.24)]",
      };
    case "SUCCESS":
      return {
        label: "Insight Ready",
        dot: "bg-emerald-400",
        glow: "ring-2 ring-emerald-500/50",
      };
    case "ERROR":
      return {
        label: "Attention Needed",
        dot: "bg-amber-400",
        glow: "ring-2 ring-amber-500/40",
      };
    case "PAUSED":
      return {
        label: "Paused",
        dot: "bg-slate-400",
        glow: "ring-1 ring-slate-600/50",
      };
    default:
      return {
        label: "Online · Ready",
        dot: "bg-emerald-400",
        glow: "ring-1 ring-slate-700/70",
      };
  }
}

export function detectWebGLSupport(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const canvas = document.createElement("canvas");
    const ctx =
      canvas.getContext("webgl2") ||
      canvas.getContext("webgl") ||
      canvas.getContext("experimental-webgl");
    return Boolean(ctx);
  } catch {
    return false;
  }
}

/**
 * Lazy-loaded Three.js 3D Avatar viewport with automatic WebGL capability probe
 * and seamless animated 2D fallback when WebGL is unavailable or Performance 2D is chosen.
 */
export function CareerAvatarStage({
  agentState,
  gender,
  coachName,
  roleTitle = "3D AI Career Companion",
  mouthOpenness,
  mouthWide = 0.2,
  userMicLevel = 0,
  quality = "balanced",
  prefer2d = false,
  modelUrl = null,
  heightClassName = "h-[360px] sm:h-[440px] lg:h-[500px]",
  className = "",
}: CareerAvatarStageProps) {
  const [webglReady, setWebglReady] = useState(true);

  useEffect(() => {
    const supported = detectWebGLSupport();
    const timer = window.setTimeout(() => setWebglReady(supported), 0);
    return () => window.clearTimeout(timer);
  }, []);

  const show2d = prefer2d || !webglReady;
  const meta = stateLabelAndStyle(agentState);

  if (show2d) {
    return (
      <div className={`relative ${className}`}>
        <CoachAvatar
          gender={gender}
          coachName={coachName}
          roleTitle={roleTitle}
          liveState={mapAgentStateTo2DState(agentState)}
          mouthLevel={mouthOpenness}
          variant="stage"
          providerLabel={webglReady ? "2D Low-Power Mode" : "2D Safe Fallback (No WebGL)"}
          className={heightClassName}
        />
      </div>
    );
  }

  return (
    <div
      className={`relative overflow-hidden rounded-2xl border border-slate-700/80 bg-[radial-gradient(ellipse_at_top,#172554_0%,#090F22_52%,#040814_100%)] transition-all duration-300 ${meta.glow} ${heightClassName} ${className}`}
    >
      <LazyCareerAvatar3D
        state={agentState}
        gender={gender}
        mouthOpenness={mouthOpenness}
        mouthWide={mouthWide}
        userMicLevel={userMicLevel}
        quality={quality}
        modelUrl={modelUrl}
        onWebglError={() => setWebglReady(false)}
      />

      {/* Top Glassmorphism HUD */}
      <div className="pointer-events-none absolute top-3 left-3 right-3 flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-2 rounded-full bg-slate-950/75 border border-slate-700/80 px-3 py-1 text-xs font-medium text-slate-100 backdrop-blur-md">
          <span className={`h-2 w-2 rounded-full ${meta.dot}`} />
          <span>{meta.label}</span>
        </div>

        <div className="inline-flex items-center gap-1.5 rounded-full bg-slate-950/70 border border-indigo-500/40 px-2.5 py-1 text-[11px] text-sky-300 backdrop-blur-md">
          <Sparkles className="h-3 w-3 text-violet-400" />
          <span>Real-Time 3D ({quality})</span>
        </div>
      </div>

      {/* Bottom Glassmorphism Identity & Audio Level */}
      <div className="pointer-events-none absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2">
        <div className="rounded-xl bg-slate-950/80 border border-slate-800/90 px-3.5 py-2 backdrop-blur-md">
          <p className="text-xs sm:text-sm font-semibold text-white">{coachName}</p>
          <p className="text-[11px] text-slate-400">{roleTitle}</p>
        </div>

        {agentState === "SPEAKING" && (
          <div className="flex items-center gap-1.5 rounded-full bg-sky-500/20 border border-sky-400/40 px-3 py-1 text-[11px] text-sky-300 backdrop-blur-md">
            <Volume2 className="h-3.5 w-3.5" />
            <div className="flex items-end gap-0.5 h-3">
              {[0.45, 0.85, 1.0, 0.7, 0.5].map((s, i) => (
                <span
                  key={i}
                  className="w-0.5 rounded-full bg-sky-400 transition-all duration-75"
                  style={{ height: `${Math.max(20, Math.round((0.25 + mouthOpenness * 0.75) * s * 100))}%` }}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
