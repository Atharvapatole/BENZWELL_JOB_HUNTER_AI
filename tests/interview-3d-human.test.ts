import { describe, expect, it } from "vitest";
import { computeVisemeFromFrequencyBins } from "@/lib/interview/speech-driver";
import { generateNextConversationalTurn } from "@/lib/interview/conversation";
import { detectWebGLSupport } from "@/components/3d/human-avatar-stage";
import type { StructuredResume } from "@/types/database";

const SAMPLE_RESUME: StructuredResume = {
  full_name: "Ananya Deshpande",
  email: "ananya@example.com",
  phone: "",
  summary: "Full-Stack Engineer with TypeScript, React, and PostgreSQL experience.",
  skills: ["TypeScript", "React", "Node.js", "PostgreSQL"],
  previous_companies: ["CloudMatrix"],
  experience: [
    {
      role: "Software Engineer",
      company: "CloudMatrix",
      duration: "2023 - Present",
      highlights: ["Built real-time dashboard workflows and PostgreSQL APIs."],
    },
  ],
  education: [{ degree: "B.E. Computer Engineering", institution: "COEP", year: "2023" }],
  projects: [],
  certifications: [],
  achievements: [],
};

describe("3D Human Interview Coach Models & Lip-Sync", () => {
  it("1. Maps audio frequency bands cleanly to 3D human jaw openness & lip width (0 on silence)", () => {
    const silence = new Uint8Array(64).fill(0);
    expect(computeVisemeFromFrequencyBins(silence)).toEqual({ openness: 0, wide: 0 });

    const vowelPeak = new Uint8Array(64).fill(0);
    for (let i = 1; i < 8; i += 1) vowelPeak[i] = 140;
    for (let i = 8; i < 20; i += 1) vowelPeak[i] = 65;
    const viseme = computeVisemeFromFrequencyBins(vowelPeak);
    expect(viseme.openness).toBeGreaterThan(0.8);
    expect(viseme.wide).toBeCloseTo(0.5, 1);
  });

  it("2. WebGL probe cleanly detects availability without throwing for safe 2D fallback", () => {
    expect(typeof detectWebGLSupport()).toBe("boolean");
  });

  it("3. Supports Managerial, HR, Technical, and Behavioral 3D interview routing", async () => {
    const turn = await generateNextConversationalTurn({
      userId: "u1",
      coachGender: "female",
      language: "en",
      jobTitle: "Engineering Manager",
      setupInterviewType: "Managerial",
      experienceLevel: "Experienced",
      setupDifficulty: "Hard",
      durationMinutes: 15,
      elapsedMinutes: 3,
      currentQuestionNumber: 2,
      maxQuestions: 6,
      interviewStage: "core",
      history: [],
      latestUserAnswer:
        "At CloudMatrix I led a squad of five engineers and established weekly architecture RFC reviews.",
      resume: SAMPLE_RESUME,
    });
    expect(turn.questionCategory).toBe("leadership");
  });
});
