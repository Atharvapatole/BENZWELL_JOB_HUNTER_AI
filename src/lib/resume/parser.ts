import mammoth from "mammoth";
import { z } from "zod";
import { callAiJson } from "@/lib/ai/router";
import type { StructuredResume } from "@/types/database";

export const MAX_RESUME_BYTES = 10 * 1024 * 1024; // 10 MB

export const ALLOWED_RESUME_MIME_TYPES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

export const StructuredResumeSchema = z.object({
  full_name: z.string().default(""),
  email: z.string().default(""),
  phone: z.string().default(""),
  location: z.string().optional().default(""),
  summary: z.string().default(""),
  skills: z.array(z.string()).default([]),
  experience: z
    .array(
      z.object({
        company: z.string().default(""),
        role: z.string().default(""),
        duration: z.string().default(""),
        location: z.string().optional().default(""),
        highlights: z.array(z.string()).default([]),
      })
    )
    .default([]),
  previous_companies: z.array(z.string()).default([]),
  education: z
    .array(
      z.object({
        institution: z.string().default(""),
        degree: z.string().default(""),
        field: z.string().optional().default(""),
        year: z.string().optional().default(""),
      })
    )
    .default([]),
  certifications: z.array(z.string()).default([]),
  projects: z
    .array(
      z.object({
        name: z.string().default(""),
        description: z.string().default(""),
        technologies: z.array(z.string()).default([]),
      })
    )
    .default([]),
  achievements: z.array(z.string()).default([]),
  years_of_experience: z.number().optional().default(0),
});

export async function extractRawTextFromResumeBuffer(
  buffer: Buffer,
  mimeType: string,
  fileName: string
): Promise<string> {
  const lower = fileName.toLowerCase();
  if (mimeType === "application/pdf" || lower.endsWith(".pdf")) {
    const { extractText } = await import("unpdf");
    const result = await extractText(new Uint8Array(buffer), { mergePages: true });
    return (result.text || "").trim();
  }

  if (
    mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    lower.endsWith(".docx")
  ) {
    const result = await mammoth.extractRawText({ buffer });
    return (result.value || "").trim();
  }

  throw new Error("Unsupported resume file format. Please upload a PDF or DOCX file.");
}

const KNOWN_SKILL_DICTIONARY = [
  "TypeScript", "JavaScript", "React", "Next.js", "Node.js", "Python", "Java", "C++", "Go",
  "SQL", "PostgreSQL", "MySQL", "MongoDB", "Supabase", "AWS", "GCP", "Azure", "Docker",
  "Kubernetes", "Tailwind CSS", "GraphQL", "REST API", "Git", "Linux", "Machine Learning",
  "AI", "PyTorch", "TensorFlow", "Data Analysis", "Excel", "Power BI", "Tableau", "Figma",
  "Digital Marketing", "SEO", "Financial Analysis", "Accounting", "Salesforce", "HubSpot",
];

export function deterministicFallbackResumeParse(
  rawText: string,
  fallbackProfile?: { fullName?: string; email?: string; mobile?: string }
): StructuredResume {
  const emailMatch = rawText.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  const phoneMatch = rawText.match(/(\+?\d[\d\s\-()]{7,18}\d)/);
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const lowerText = rawText.toLowerCase();
  const detectedSkills = KNOWN_SKILL_DICTIONARY.filter((skill) =>
    lowerText.includes(skill.toLowerCase())
  );

  return {
    full_name: fallbackProfile?.fullName || lines[0]?.slice(0, 80) || "",
    email: emailMatch?.[0] || fallbackProfile?.email || "",
    phone: phoneMatch?.[0]?.trim() || fallbackProfile?.mobile || "",
    location: "",
    summary: lines.slice(1, 5).join(" ").slice(0, 400),
    skills: detectedSkills,
    experience: [],
    previous_companies: [],
    education: [],
    certifications: [],
    projects: [],
    achievements: [],
    years_of_experience: 0,
  };
}

export async function parseResumeWithAi(params: {
  rawText: string;
  userId?: string;
  fallbackProfile?: { fullName?: string; email?: string; mobile?: string };
}): Promise<{
  structured: StructuredResume;
  usedAi: boolean;
  provider?: string;
  model?: string;
  warning?: string;
}> {
  const clipped = params.rawText.slice(0, 18000);
  if (!clipped || clipped.length < 20) {
    return {
      structured: deterministicFallbackResumeParse(params.rawText, params.fallbackProfile),
      usedAi: false,
      warning: "Very little readable text was found in this file. If it is a scanned image PDF, please upload a text-based PDF or DOCX.",
    };
  }

  const aiResult = await callAiJson(
    {
      userId: params.userId,
      operation: "resume_extraction",
      temperature: 0.1,
      maxTokens: 2800,
      cacheTtlMs: 5 * 60 * 1000,
      systemPrompt: `You are a strictly factual resume parser for BENZWELL AI.
Extract structured resume data ONLY from the provided resume text into valid JSON matching this schema:
{
  "full_name": string,
  "email": string,
  "phone": string,
  "location": string,
  "summary": string,
  "skills": string[],
  "experience": [{ "company": string, "role": string, "duration": string, "location": string, "highlights": string[] }],
  "previous_companies": string[],
  "education": [{ "institution": string, "degree": string, "field": string, "year": string }],
  "certifications": string[],
  "projects": [{ "name": string, "description": string, "technologies": string[] }],
  "achievements": string[],
  "years_of_experience": number
}
CRITICAL RULES:
1. NEVER invent, exaggerate, or infer qualifications, companies, degrees, skills, or achievements not present in the resume text.
2. If a field is missing from the resume, leave it as "" or [].
3. Output pure JSON only.`,
      userPrompt: `RESUME TEXT:\n${clipped}`,
    },
    StructuredResumeSchema
  );

  if (aiResult.ok && aiResult.data) {
    return {
      structured: aiResult.data,
      usedAi: true,
      provider: aiResult.provider,
      model: aiResult.model,
    };
  }

  return {
    structured: deterministicFallbackResumeParse(params.rawText, params.fallbackProfile),
    usedAi: false,
    warning: aiResult.setupRequired
      ? "AI providers are not configured yet; basic contact & skill extraction was applied. You can edit all fields manually or add an AI key."
      : `AI extraction unavailable (${aiResult.error}); basic extraction applied.`,
  };
}
