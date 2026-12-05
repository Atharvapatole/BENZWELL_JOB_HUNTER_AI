import fs from "fs";
import path from "path";
import { describe, expect, it, beforeAll } from "vitest";
import { decryptSecret, encryptSecret, generateSecureToken, hashToken, maskSecret, timingSafeEqualStr } from "@/lib/crypto";
import { normalizeUrl, sanitizeErrorMessage, stripHtml } from "@/lib/utils";
import { scoreJobMatch } from "@/lib/jobs/matcher";
import { deterministicFallbackResumeParse } from "@/lib/resume/parser";
import { generateResumePdfBuffer, renderResumeMarkdown } from "@/lib/resume/pdf-generator";
import { extractJsonFromAiResponse } from "@/lib/ai/router";
import { checkRateLimit } from "@/lib/rate-limit";

beforeAll(() => {
  process.env.APP_ENCRYPTION_KEY = "benzwell-test-encryption-key-32-chars!";
});

describe("BENZWELL AI Security & Crypto", () => {
  it("encrypts and decrypts secrets symmetrically with AES-256-GCM", () => {
    const original = "gsk_super_secret_api_key_123456";
    const encrypted = encryptSecret(original);
    expect(encrypted).not.toContain(original);
    expect(encrypted.split(".")).toHaveLength(3);
    expect(decryptSecret(encrypted)).toBe(original);
  });

  it("hashes single-use Telegram tokens deterministically", () => {
    const token = generateSecureToken(20);
    expect(token.length).toBeGreaterThan(20);
    expect(hashToken(token)).toBe(hashToken(token));
    expect(hashToken(token)).not.toBe(token);
  });

  it("masks secrets and performs timing-safe comparison", () => {
    expect(maskSecret("sk-1234567890abcd")).toBe("sk-1••••••••abcd");
    expect(timingSafeEqualStr("secret123", "secret123")).toBe(true);
    expect(timingSafeEqualStr("secret123", "secret124")).toBe(false);
  });

  it("sanitizes leaked API tokens from error messages", () => {
    const msg = sanitizeErrorMessage(new Error("Auth failed with sk-abcdef1234567890"));
    expect(msg).not.toContain("sk-abcdef1234567890");
    expect(msg).toContain("[REDACTED]");
  });
});

describe("BENZWELL AI Job Deduplication & Matching Engine", () => {
  it("normalizes tracking query parameters for duplicate URL detection", () => {
    const u1 = normalizeUrl("https://Boards.Greenhouse.io/stripe/jobs/123?utm_source=linkedin&gh_src=abc");
    const u2 = normalizeUrl("https://boards.greenhouse.io/stripe/jobs/123/");
    expect(u1).toBe(u2);
  });

  it("strips HTML cleanly from job descriptions", () => {
    expect(stripHtml("<div><h1>Engineer</h1><p>React &amp; TypeScript</p></div>")).toBe(
      "Engineer React & TypeScript"
    );
  });

  it("scores dream company high-skill matches accurately and does not reject undisclosed salary", () => {
    const res = scoreJobMatch({
      job: {
        title: "Senior Frontend Developer",
        company: "Microsoft",
        description: "Build web applications with React, Next.js, TypeScript, and Tailwind CSS.",
        requirements: ["React", "TypeScript", "Next.js", "GraphQL"],
        location: "Remote",
        is_remote: true,
        salary_min: null,
        salary_max: null,
        job_type: "Full-time",
        experience: "Senior",
      },
      resume: {
        full_name: "Atharva",
        email: "a@example.com",
        phone: "1234567890",
        summary: "Frontend engineer",
        skills: ["React", "TypeScript", "Next.js", "Tailwind CSS"],
        experience: [],
        previous_companies: [],
        education: [{ institution: "Pune University", degree: "B.E. Computer Science" }],
        certifications: [],
        projects: [],
        achievements: [],
      },
      preferences: {
        job_titles: ["Frontend Developer"],
        skills: ["React", "TypeScript"],
        dream_companies: ["Microsoft"],
        priority_companies: ["Microsoft"],
        remote_preference: "remote",
        experience_level: "Senior",
        minimum_salary: 100000,
        salary_negotiable: true,
      },
    });

    expect(res.is_dream_company).toBe(true);
    expect(res.match_score).toBeGreaterThanOrEqual(90);
    expect(res.matched_skills).toContain("React");
    expect(res.missing_skills).toContain("GraphQL");
    expect(res.salary_score).toBe(85);
  });

  it("penalizes excluded companies heavily", () => {
    const res = scoreJobMatch({
      job: {
        title: "Frontend Developer",
        company: "Excluded Corp",
        description: "React TypeScript",
        requirements: ["React"],
        location: "Remote",
        is_remote: true,
        salary_min: null,
        salary_max: null,
        job_type: "Full-time",
        experience: "Mid-Level",
      },
      resume: null,
      preferences: {
        skills: ["React"],
        excluded_companies: ["Excluded Corp"],
      },
    });
    expect(res.match_score).toBeLessThanOrEqual(15);
  });
});

describe("BENZWELL AI Resume & AI JSON Utilities", () => {
  it("parses contact details and skills deterministically without fabricating data", () => {
    const parsed = deterministicFallbackResumeParse(
      "Atharva Patole\natharva@example.com\n+91 9876543210\nExperienced with React, Next.js, TypeScript, and PostgreSQL."
    );
    expect(parsed.email).toBe("atharva@example.com");
    expect(parsed.skills).toContain("React");
    expect(parsed.skills).toContain("TypeScript");
    expect(parsed.experience).toEqual([]);
  });

  it("renders markdown and valid binary PDF for tailored resumes", async () => {
    const sample = {
      full_name: "Atharva Patole",
      email: "atharva@example.com",
      phone: "+91 9876543210",
      summary: "Full-stack engineer focused on Next.js and AI.",
      skills: ["TypeScript", "Next.js", "Supabase"],
      experience: [
        { company: "Benzwell", role: "Lead Engineer", duration: "2024-2026", highlights: ["Built AI pipelines"] },
      ],
      previous_companies: ["Benzwell"],
      education: [{ institution: "University", degree: "B.Tech", year: "2023" }],
      certifications: [],
      projects: [],
      achievements: [],
    };
    const md = renderResumeMarkdown(sample);
    expect(md).toContain("# Atharva Patole");
    const pdf = await generateResumePdfBuffer(sample);
    expect(pdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  });

  it("parses JSON wrapped in markdown fences from AI models", () => {
    const out = extractJsonFromAiResponse('```json\n{"job_categories":["Technology"],"skills":["React"]}\n```') as {
      job_categories: string[];
    };
    expect(out.job_categories).toEqual(["Technology"]);
  });

  it("enforces sliding-window rate limits", () => {
    const key = `test-rl-${Date.now()}`;
    expect(checkRateLimit(key, 2, 60000).allowed).toBe(true);
    expect(checkRateLimit(key, 2, 60000).allowed).toBe(true);
    expect(checkRateLimit(key, 2, 60000).allowed).toBe(false);
  });
});

describe("BENZWELL AI SQL Migration Ordering & Dependency Safety", () => {
  it("creates public.profiles before any function, FK, or policy references it", () => {
    const m1 = fs.readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/001_initial_schema.sql"),
      "utf8"
    );
    const m2 = fs.readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/002_storage_setup.sql"),
      "utf8"
    );
    const m3 = fs.readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/003_security_policies.sql"),
      "utf8"
    );

    const profilesCreateIdx = m1.indexOf("CREATE TABLE IF NOT EXISTS public.profiles");
    expect(profilesCreateIdx).toBeGreaterThan(-1);

    // 001 must NOT define is_superadmin() or RLS policies before profiles
    expect(m1.includes("CREATE OR REPLACE FUNCTION public.is_superadmin")).toBe(false);

    // Every reference to public.profiles inside 001 must appear AFTER CREATE TABLE public.profiles
    const firstRefAfterCreate = m1.indexOf("public.profiles", profilesCreateIdx + 10);
    const firstRefAny = m1.indexOf("public.profiles");
    expect(firstRefAny).toBe(m1.indexOf("public.profiles", profilesCreateIdx));
    expect(firstRefAfterCreate).toBeGreaterThan(profilesCreateIdx);

    // 002 must create private resumes & resume-versions buckets without ALTER TABLE storage.objects
    expect(m2).toContain("'resumes'");
    expect(m2).toContain("'resume-versions'");
    expect(m2).toContain("FALSE");
    expect(m2).toContain("storage.foldername(name)");
    expect(m2).not.toMatch(/^\s*ALTER\s+TABLE\s+storage\.objects/im);

    // 003 must define is_superadmin(), role escalation trigger, and RLS policies
    expect(m3).toContain("CREATE OR REPLACE FUNCTION public.is_superadmin()");
    expect(m3).toContain("prevent_role_self_escalation");
    expect(m3).toContain("ENABLE ROW LEVEL SECURITY");
  });
});

describe("BENZWELL AI Dream Companies Non-Restrictive Matching", () => {
  it("never sacrifices role relevance just because a company is a dream company", () => {
    const relevantNonDream = scoreJobMatch({
      job: {
        title: "Frontend Developer",
        company: "Acme Tech",
        description: "React TypeScript Next.js Tailwind CSS frontend role",
        requirements: ["React", "TypeScript", "Next.js"],
        location: "Remote",
        is_remote: true,
        salary_min: null,
        salary_max: null,
        job_type: "Full-time",
        experience: "Mid-Level",
        posted_at: new Date().toISOString(),
      },
      resume: {
        full_name: "Test User",
        email: "u@example.com",
        phone: "123",
        summary: "Frontend engineer",
        skills: ["React", "TypeScript", "Next.js", "Tailwind CSS"],
        experience: [],
        previous_companies: [],
        education: [{ institution: "Uni", degree: "B.Tech" }],
        certifications: [],
        projects: [],
        achievements: [],
      },
      preferences: {
        job_titles: ["Frontend Developer"],
        skills: ["React", "TypeScript"],
        dream_companies: ["Google", "Microsoft", "NVIDIA"],
        remote_preference: "remote",
        experience_level: "Mid-Level",
      },
    });

    const irrelevantDream = scoreJobMatch({
      job: {
        title: "Executive Chef",
        company: "Google",
        description: "Manage corporate kitchen and culinary operations.",
        requirements: ["Culinary Arts", "Food Safety"],
        location: "On-site",
        is_remote: false,
        salary_min: null,
        salary_max: null,
        job_type: "Full-time",
        experience: "Executive",
      },
      resume: {
        full_name: "Test User",
        email: "u@example.com",
        phone: "123",
        summary: "Frontend engineer",
        skills: ["React", "TypeScript", "Next.js", "Tailwind CSS"],
        experience: [],
        previous_companies: [],
        education: [{ institution: "Uni", degree: "B.Tech" }],
        certifications: [],
        projects: [],
        achievements: [],
      },
      preferences: {
        job_titles: ["Frontend Developer"],
        skills: ["React", "TypeScript"],
        dream_companies: ["Google", "Microsoft", "NVIDIA"],
        remote_preference: "remote",
        experience_level: "Mid-Level",
      },
    });

    expect(relevantNonDream.is_dream_company).toBe(false);
    expect(irrelevantDream.is_dream_company).toBe(true);
    expect(relevantNonDream.match_score).toBeGreaterThan(irrelevantDream.match_score);
  });
});
