"use client";

import { getLanguageSpec, pickBestSpeechVoice } from "@/lib/interview/languages";
import type { CoachGender } from "@/types/database";

export interface LipSyncFrame {
  mouthOpenness: number;
  mouthWide: number;
  isSpeaking: boolean;
}

/**
 * Computes normalized mouth openness & vowel-formant width from real FFT frequency bins.
 */
export function computeVisemeFromFrequencyBins(bins: Uint8Array): {
  openness: number;
  wide: number;
} {
  if (!bins || bins.length < 8) return { openness: 0, wide: 0 };
  let lowSum = 0;
  let midSum = 0;
  const lowEnd = Math.min(8, bins.length);
  const midEnd = Math.min(20, bins.length);

  for (let i = 1; i < lowEnd; i += 1) lowSum += bins[i];
  for (let i = lowEnd; i < midEnd; i += 1) midSum += bins[i];

  const lowAvg = lowSum / Math.max(1, lowEnd - 1);
  const midAvg = midSum / Math.max(1, midEnd - lowEnd);

  return {
    openness: Math.min(1, Math.max(0, lowAvg / 145)),
    wide: Math.min(1, Math.max(0, midAvg / 130)),
  };
}

export class SpeechVisemeController {
  private audioEl: HTMLAudioElement | null = null;
  private audioCtx: AudioContext | null = null;
  private rafId: number | null = null;
  private speechToken = 0;
  private onFrame: (frame: LipSyncFrame) => void;

  constructor(onFrame: (frame: LipSyncFrame) => void) {
    this.onFrame = onFrame;
  }

  public stop(): void {
    this.speechToken += 1;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    try {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // ignore
    }
    if (this.audioEl) {
      try {
        this.audioEl.pause();
        this.audioEl.src = "";
      } catch {
        // ignore
      }
      this.audioEl = null;
    }
    this.onFrame({ mouthOpenness: 0, mouthWide: 0, isSpeaking: false });
  }

  public dispose(): void {
    this.stop();
    try {
      this.audioCtx?.close();
    } catch {
      // ignore
    }
    this.audioCtx = null;
  }

  public async speak(params: {
    text: string;
    language: string;
    coachGender: CoachGender;
    rate?: number;
    voiceNameOverride?: string;
    ttsProvider?: string;
    onComplete?: () => void;
    onFallbackNotice?: (msg: string) => void;
  }): Promise<void> {
    this.stop();
    const myToken = ++this.speechToken;
    const cleanText = params.text.trim();
    if (!cleanText) {
      params.onComplete?.();
      return;
    }

    const done = () => {
      if (this.speechToken !== myToken) return;
      if (this.rafId !== null) {
        window.cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      this.onFrame({ mouthOpenness: 0, mouthWide: 0, isSpeaking: false });
      params.onComplete?.();
    };

    // Attempt server TTS if an external TTS provider is configured in Superadmin
    if (params.ttsProvider && params.ttsProvider !== "browser_speech") {
      try {
        const res = await fetch("/api/interview/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: cleanText,
            language: params.language,
            coachGender: params.coachGender,
            rate: params.rate ?? 1.0,
          }),
        });
        if (this.speechToken !== myToken) return;
        const ct = res.headers.get("content-type") || "";
        if (res.ok && ct.startsWith("audio/")) {
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          const audio = new Audio(url);
          this.audioEl = audio;

          try {
            const Ctx =
              window.AudioContext ||
              (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
            const ctx = this.audioCtx || new Ctx();
            this.audioCtx = ctx;
            const src = ctx.createMediaElementSource(audio);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 128;
            src.connect(analyser);
            analyser.connect(ctx.destination);
            const bins = new Uint8Array(analyser.frequencyBinCount);

            const sampleAudio = () => {
              if (this.speechToken !== myToken || audio.paused || audio.ended) return;
              analyser.getByteFrequencyData(bins);
              const v = computeVisemeFromFrequencyBins(bins);
              this.onFrame({ mouthOpenness: v.openness, mouthWide: v.wide, isSpeaking: true });
              this.rafId = window.requestAnimationFrame(sampleAudio);
            };
            this.rafId = window.requestAnimationFrame(sampleAudio);
          } catch {
            const pulse = () => {
              if (this.speechToken !== myToken) return;
              const t = performance.now();
              this.onFrame({
                mouthOpenness: 0.35 + Math.abs(Math.sin(t * 0.015)) * 0.5,
                mouthWide: 0.3 + Math.abs(Math.cos(t * 0.01)) * 0.4,
                isSpeaking: true,
              });
              this.rafId = window.requestAnimationFrame(pulse);
            };
            this.rafId = window.requestAnimationFrame(pulse);
          }

          audio.onended = () => {
            URL.revokeObjectURL(url);
            done();
          };
          audio.onerror = () => {
            URL.revokeObjectURL(url);
            done();
          };
          await audio.play();
          return;
        } else {
          const info = await res.json().catch(() => null);
          if (info?.fallbackReason) params.onFallbackNotice?.(String(info.fallbackReason));
        }
      } catch {
        params.onFallbackNotice?.("External TTS unavailable; using browser voice fallback.");
      }
    }

    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      params.onFallbackNotice?.("Browser speech synthesis unavailable; displaying captions cleanly.");
      done();
      return;
    }

    const synth = window.speechSynthesis;
    const voices = synth.getVoices();
    const spec = getLanguageSpec(params.language);
    const chosenOverride = params.voiceNameOverride
      ? voices.find((v) => v.name === params.voiceNameOverride) || null
      : null;
    const autoPicked = pickBestSpeechVoice(voices, params.language, params.coachGender);

    const utter = new SpeechSynthesisUtterance(cleanText);
    utter.lang = spec.bcp47;
    utter.voice = chosenOverride || autoPicked.voice;
    utter.rate = params.rate ?? 1.0;
    utter.pitch = chosenOverride ? 1.0 : autoPicked.recommendedPitch;

    let lastWordMs = performance.now();
    let wordCharEnergy = 0.7;

    utter.onboundary = (ev) => {
      lastWordMs = performance.now();
      const idx = ev.charIndex || 0;
      const char = cleanText[idx]?.toLowerCase() || "";
      // Open wider for vowels, widen lips for crisp consonants
      wordCharEnergy = /[aeiouअआइईउऊएऐओऔ]/.test(char) ? 0.92 : 0.58;
    };

    const driveSynthVisemes = () => {
      if (this.speechToken !== myToken) return;
      if (!synth.speaking) {
        done();
        return;
      }
      const age = performance.now() - lastWordMs;
      const decay = age < 260 ? 1 : Math.max(0.18, 1 - (age - 260) / 300);
      const t = performance.now();
      const wave = 0.55 + Math.sin(t * 0.022) * 0.3;
      const openness = Math.min(1, Math.max(0.08, wordCharEnergy * wave * decay));
      const wide = Math.min(1, Math.max(0.1, (0.4 + Math.cos(t * 0.017) * 0.35) * decay));
      this.onFrame({ mouthOpenness: openness, mouthWide: wide, isSpeaking: true });
      this.rafId = window.requestAnimationFrame(driveSynthVisemes);
    };

    utter.onstart = () => {
      if (this.speechToken !== myToken) return;
      this.rafId = window.requestAnimationFrame(driveSynthVisemes);
    };
    utter.onend = done;
    utter.onerror = done;

    synth.speak(utter);
  }
}
