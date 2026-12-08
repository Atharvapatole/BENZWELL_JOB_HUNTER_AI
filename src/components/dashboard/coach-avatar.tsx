"use client";

import React, { useEffect, useRef, useState } from "react";
import { Sparkles, Volume2 } from "lucide-react";
import type { CoachGender, LiveInterviewState } from "@/types/database";

interface CoachAvatarProps {
  gender: CoachGender;
  coachName: string;
  roleTitle?: string;
  liveState?: LiveInterviewState;
  /** Real-time lip-sync amplitude 0..1 driven by audio/speech events */
  mouthLevel?: number;
  variant?: "stage" | "preview";
  providerLabel?: string;
  className?: string;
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
        ringClass: "ring-2 ring-emerald-400/50 shadow-[0_0_40px_rgba(16,185,129,0.28)]",
      };
    case "FOLLOW_UP":
      return {
        label: "Follow-up Question",
        dotClass: "bg-sky-400 animate-pulse",
        ringClass: "ring-2 ring-sky-400/50 shadow-[0_0_36px_rgba(56,189,248,0.24)]",
      };
    case "USER_SPEAKING":
      return {
        label: "Listening to You",
        dotClass: "bg-teal-400 animate-ping",
        ringClass: "ring-2 ring-teal-400/45 shadow-[0_0_30px_rgba(45,212,191,0.2)]",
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
        dotClass: "bg-violet-400 animate-pulse",
        ringClass: "ring-2 ring-violet-400/40",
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
        dotClass: "bg-slate-400",
        ringClass: "ring-1 ring-slate-600/40",
      };
  }
}

/**
 * Animated real-time vector interviewer seated in a virtual video meeting room.
 * Renders distinct male & female anatomy, attire, eye blinks, head nods, breathing,
 * and dynamic lip aperture synced to Web Speech synthesis boundaries or Web Audio analyser amplitude.
 */
export function CoachAvatar({
  gender,
  coachName,
  roleTitle = "AI Interviewer",
  liveState = "READY",
  mouthLevel = 0,
  variant = "stage",
  providerLabel = "Live Interactive Avatar",
  className = "",
}: CoachAvatarProps) {
  const [blink, setBlink] = useState(false);
  const [headPose, setHeadPose] = useState({ x: 0, y: 0, rot: 0, breath: 0 });
  const rafRef = useRef<number | null>(null);

  // Natural blinking loop (every 2.8s to 5.2s)
  useEffect(() => {
    let blinkTimeout: number | undefined;
    let reopenTimeout: number | undefined;

    const scheduleBlink = () => {
      const delay = 2600 + Math.random() * 2600;
      blinkTimeout = window.setTimeout(() => {
        setBlink(true);
        reopenTimeout = window.setTimeout(() => {
          setBlink(false);
          scheduleBlink();
        }, 145);
      }, delay);
    };

    scheduleBlink();
    return () => {
      if (blinkTimeout) window.clearTimeout(blinkTimeout);
      if (reopenTimeout) window.clearTimeout(reopenTimeout);
    };
  }, []);

  // Natural idle breathing, listening head nods, and thinking gaze shifts
  useEffect(() => {
    const t0 = performance.now();
    const tick = (now: number) => {
      const elapsed = (now - t0) / 1000;
      const breath = Math.sin(elapsed * 1.4) * 1.4;

      let x = Math.sin(elapsed * 0.65) * 1.2;
      let y = Math.cos(elapsed * 0.9) * 0.9;
      let rot = Math.sin(elapsed * 0.5) * 0.9;

      if (liveState === "COACH_SPEAKING" || liveState === "FOLLOW_UP") {
        y += Math.sin(elapsed * 2.8) * 1.8;
        rot += Math.sin(elapsed * 1.7) * 1.6;
      } else if (liveState === "USER_SPEAKING" || liveState === "WAITING_FOR_USER") {
        // Attentive subtle nod & engaged tilt while listening
        y += Math.sin(elapsed * 2.1) * 1.4;
        rot = 1.6 + Math.sin(elapsed * 0.7) * 0.6;
      } else if (liveState === "AI_THINKING" || liveState === "TRANSCRIBING") {
        x += 2.2;
        y -= 1.2;
        rot = -2.2;
      }

      setHeadPose({ x, y, rot, breath });
      rafRef.current = window.requestAnimationFrame(tick);
    };

    rafRef.current = window.requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    };
  }, [liveState]);

  const isFemale = gender === "female";
  const clampedMouth = Math.max(0, Math.min(1, mouthLevel));
  const isSpeaking = liveState === "COACH_SPEAKING" || liveState === "FOLLOW_UP";
  const openHeight = isSpeaking ? 2.5 + clampedMouth * 12 : liveState === "INTERVIEW_COMPLETED" ? 2.5 : 1.1;
  const mouthWidth = isSpeaking ? 18 + (1 - clampedMouth) * 4 : 21;
  const smileCurve = liveState === "INTERVIEW_COMPLETED" || liveState === "USER_SPEAKING" ? 4.2 : 2.2;
  const badge = stateBadgeMeta(liveState);

  const skinBase = isFemale ? "#E8B899" : "#DFAA88";
  const skinShadow = isFemale ? "#CE9572" : "#C58965";
  const hairMain = isFemale ? "#2B1E1B" : "#1F242D";
  const hairHighlight = isFemale ? "#46312C" : "#343B49";
  const suitMain = isFemale ? "#1E293B" : "#172030";
  const suitLapel = isFemale ? "#334155" : "#243247";
  const innerTop = isFemale ? "#F1F5F9" : "#E2E8F0";

  const heightCls = variant === "preview" ? "h-44" : "h-[360px] sm:h-[430px] lg:h-[480px]";

  return (
    <div
      className={`relative overflow-hidden rounded-2xl border border-slate-700/80 bg-[#0A1326] select-none transition-all duration-300 ${badge.ringClass} ${heightCls} ${className}`}
    >
      {/* Virtual Studio Office Backdrop */}
      <svg
        viewBox="0 0 600 440"
        preserveAspectRatio="xMidYMid slice"
        className="h-full w-full"
        aria-label={`${coachName} - ${isFemale ? "Female" : "Male"} AI Coach`}
      >
        <defs>
          <linearGradient id={`bg-${gender}-${variant}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={isFemale ? "#0E1A30" : "#0B1528"} />
            <stop offset="55%" stopColor="#13223D" />
            <stop offset="100%" stopColor="#091120" />
          </linearGradient>
          <radialGradient id={`glow-${gender}-${variant}`} cx="50%" cy="42%" r="52%">
            <stop offset="0%" stopColor={isFemale ? "rgba(16,185,129,0.22)" : "rgba(56,189,248,0.22)"} />
            <stop offset="100%" stopColor="rgba(10,19,38,0)" />
          </radialGradient>
          <linearGradient id={`skin-${gender}-${variant}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={skinBase} />
            <stop offset="100%" stopColor={skinShadow} />
          </linearGradient>
        </defs>

        {/* Studio Room & Bokeh Depth */}
        <rect width="600" height="440" fill={`url(#bg-${gender}-${variant})`} />
        <rect width="600" height="440" fill={`url(#glow-${gender}-${variant})`} />

        {/* Subtle Architectural Studio Panels */}
        <rect x="34" y="34" width="110" height="210" rx="10" fill="rgba(255,255,255,0.03)" stroke="rgba(255,255,255,0.06)" />
        <rect x="456" y="48" width="110" height="190" rx="10" fill="rgba(255,255,255,0.03)" stroke="rgba(255,255,255,0.06)" />
        <circle cx="90" cy="96" r="24" fill="rgba(16,185,129,0.07)" />
        <circle cx="515" cy="112" r="32" fill="rgba(56,189,248,0.07)" />

        {/* Subtle Desk Line */}
        <rect x="0" y="405" width="600" height="35" fill="rgba(15,23,42,0.75)" />

        {/* Shoulders & Professional Suit */}
        <g transform={`translate(0, ${headPose.breath})`}>
          {/* Back hair layer for Female coach */}
          {isFemale && (
            <path
              d="M214,178 C196,245 198,325 224,352 L376,352 C402,325 404,245 386,178 Z"
              fill={hairMain}
            />
          )}

          {/* Torso Suit */}
          <path
            d="M148,440 C156,348 214,316 300,316 C386,316 444,348 452,440 Z"
            fill={suitMain}
          />
          {/* Inner Shirt / Blouse V-neck */}
          <path
            d="M256,318 L300,398 L344,318 C326,310 274,310 256,318 Z"
            fill={innerTop}
          />
          {/* Blazer Lapels */}
          <path d="M256,318 L228,365 L276,408 L298,395 Z" fill={suitLapel} />
          <path d="M344,318 L372,365 L324,408 L302,395 Z" fill={suitLapel} />

          {/* Male tie vs Female minimalist necklace */}
          {!isFemale ? (
            <path d="M292,332 L308,332 L312,418 L300,432 L288,418 Z" fill="#0F766E" />
          ) : (
            <path
              d="M274,335 Q300,353 326,335"
              fill="none"
              stroke="#EAB308"
              strokeWidth="2.2"
              opacity="0.85"
            />
          )}

          {/* Neck */}
          <path
            d="M273,270 L273,322 Q300,338 327,322 L327,270 Z"
            fill={skinShadow}
          />
        </g>

        {/* Animated Head & Face */}
        <g
          transform={`translate(${300 + headPose.x}, ${190 + headPose.y}) rotate(${headPose.rot})`}
        >
          {/* Ears */}
          <ellipse cx="-68" cy="10" rx="11" ry="18" fill={skinShadow} />
          <ellipse cx="68" cy="10" rx="11" ry="18" fill={skinShadow} />
          {isFemale && (
            <>
              <circle cx="-69" cy="24" r="3.5" fill="#FACC15" />
              <circle cx="69" cy="24" r="3.5" fill="#FACC15" />
            </>
          )}

          {/* Face Contour */}
          <path
            d={
              isFemale
                ? "M-66,-18 C-66,-72 66,-72 66,-18 C66,46 42,88 0,94 C-42,88 -66,46 -66,-18 Z"
                : "M-69,-20 C-69,-74 69,-74 69,-20 C69,36 48,84 0,95 C-48,84 -69,36 -69,-20 Z"
            }
            fill={`url(#skin-${gender}-${variant})`}
          />

          {/* Cheek warmth */}
          <ellipse cx="-38" cy="24" rx="14" ry="8" fill="rgba(225,105,95,0.16)" />
          <ellipse cx="38" cy="24" rx="14" ry="8" fill="rgba(225,105,95,0.16)" />

          {/* Hair Top / Framing */}
          {isFemale ? (
            <>
              <path
                d="M-74,-8 C-78,-78 78,-78 74,-8 C68,-44 38,-62 0,-56 C-36,-50 -64,-34 -74,-8 Z"
                fill={hairMain}
              />
              <path
                d="M-66,-28 C-34,-60 12,-66 48,-46 C22,-42 -22,-38 -66,-28 Z"
                fill={hairHighlight}
                opacity="0.7"
              />
            </>
          ) : (
            <>
              <path
                d="M-72,-14 C-74,-78 74,-78 72,-14 C64,-44 38,-55 0,-55 C-38,-55 -64,-44 -72,-14 Z"
                fill={hairMain}
              />
              <path
                d="M-46,-56 Q0,-72 48,-52"
                fill="none"
                stroke={hairHighlight}
                strokeWidth="7"
                strokeLinecap="round"
                opacity="0.6"
              />
            </>
          )}

          {/* Eyebrows */}
          <path
            d={isFemale ? "M-44,-14 Q-26,-24 -10,-15" : "M-46,-17 Q-26,-23 -8,-16"}
            fill="none"
            stroke={hairMain}
            strokeWidth={isFemale ? "3.4" : "4.8"}
            strokeLinecap="round"
            transform={
              liveState === "AI_THINKING" ? "translate(0, -3)" : isSpeaking ? "translate(0, -1)" : ""
            }
          />
          <path
            d={isFemale ? "M10,-15 Q26,-24 44,-14" : "M8,-16 Q26,-23 46,-17"}
            fill="none"
            stroke={hairMain}
            strokeWidth={isFemale ? "3.4" : "4.8"}
            strokeLinecap="round"
            transform={
              liveState === "AI_THINKING" ? "translate(0, -1)" : isSpeaking ? "translate(0, -1)" : ""
            }
          />

          {/* Eyes (Natural Blink + Thinking Gaze) */}
          {blink ? (
            <>
              <path d="M-40,2 Q-26,7 -12,2" fill="none" stroke="#1E293B" strokeWidth="3" strokeLinecap="round" />
              <path d="M12,2 Q26,7 40,2" fill="none" stroke="#1E293B" strokeWidth="3" strokeLinecap="round" />
            </>
          ) : (
            <>
              <ellipse cx="-26" cy="2" rx="13" ry="8" fill="#FFFFFF" />
              <ellipse cx="26" cy="2" rx="13" ry="8" fill="#FFFFFF" />
              <circle
                cx={liveState === "AI_THINKING" ? -23 : -26}
                cy={liveState === "AI_THINKING" ? 0 : 2}
                r="5.6"
                fill="#1E293B"
              />
              <circle
                cx={liveState === "AI_THINKING" ? 29 : 26}
                cy={liveState === "AI_THINKING" ? 0 : 2}
                r="5.6"
                fill="#1E293B"
              />
              <circle cx="-24" cy="0" r="1.9" fill="#FFFFFF" />
              <circle cx="28" cy="0" r="1.9" fill="#FFFFFF" />
            </>
          )}

          {/* Nose */}
          <path
            d="M0,-2 L-4,24 Q0,28 5,24"
            fill="none"
            stroke={skinShadow}
            strokeWidth="2.6"
            strokeLinecap="round"
          />

          {/* Lip-Synced Mouth */}
          <g transform="translate(0, 48)">
            {openHeight > 2.2 ? (
              <>
                <ellipse
                  cx="0"
                  cy={openHeight * 0.35}
                  rx={mouthWidth}
                  ry={openHeight}
                  fill="#6B1D2F"
                />
                <path
                  d={`M-${mouthWidth * 0.72},-${openHeight * 0.25} Q0,-${openHeight * 0.45} ${mouthWidth * 0.72},-${openHeight * 0.25} L${mouthWidth * 0.65},${Math.min(3.5, openHeight * 0.3)} L-${mouthWidth * 0.65},${Math.min(3.5, openHeight * 0.3)} Z`}
                  fill="#F8FAFC"
                />
                <ellipse cx="0" cy={openHeight * 0.9} rx={mouthWidth * 0.55} ry={openHeight * 0.35} fill="#C25967" />
              </>
            ) : null}
            <path
              d={`M-${mouthWidth},0 Q0,${smileCurve + openHeight * 0.4} ${mouthWidth},0`}
              fill="none"
              stroke={isFemale ? "#B24658" : "#8F4745"}
              strokeWidth={isFemale ? "3.2" : "2.8"}
              strokeLinecap="round"
            />
          </g>
        </g>
      </svg>

      {/* Top Overlay: State Pill & Provider */}
      <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2 pointer-events-none">
        <div className="inline-flex items-center gap-2 rounded-full bg-slate-950/80 border border-slate-700/80 px-3 py-1 text-xs font-medium text-slate-100 backdrop-blur-md">
          <span className={`h-2 w-2 rounded-full ${badge.dotClass}`} />
          <span>{badge.label}</span>
        </div>

        {variant === "stage" && (
          <div className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-slate-950/75 border border-slate-700/70 px-2.5 py-1 text-[11px] text-slate-300 backdrop-blur-md">
            <Sparkles className="h-3 w-3 text-emerald-400" />
            <span>{providerLabel}</span>
          </div>
        )}
      </div>

      {/* Bottom Overlay: Coach Identity & Real-Time Audio Meter */}
      <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2">
        <div className="rounded-xl bg-slate-950/85 border border-slate-800 px-3 py-1.5 backdrop-blur-md">
          <p className="text-xs sm:text-sm font-semibold text-white">{coachName}</p>
          <p className="text-[11px] text-slate-400">
            {roleTitle} · {isFemale ? "Female" : "Male"} Coach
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
                  style={{ height: `${Math.max(25, Math.round((0.3 + clampedMouth * 0.7) * scale * 100))}%` }}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
