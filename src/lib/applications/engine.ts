import { z } from "zod";
import { callAiJson } from "@/lib/ai/router";
import { generateResumePdfBuffer, renderResumeMarkdown } from "@/lib/resume/pdf-generator";
import { getSupabaseAdminClient, writeAuditLog } from "@/lib/supabase/admin";
import { ensurePrivateBucketExists } from "@/lib/supabase/storage";
import type {
  ApplicationRecord,
  ApplicationStatus,
  JobPreferences,
  JobRecord,
  PreparedAnswer,
  StructuredResume,
} from "@/types/database";

const TailoredPackageSchema = z.object({
  tailored_summary: z.string().min(10),
  prioritized_skills: z.array(z.string()).default([]),
  recommendations: z.array(z.string()).default([]),
  cover_letter: z.string().min(30),
  prepared_answers: z
    .array(
      z.object({
        question: z.string(),
        answer: z.string(),
        requires_user_review: z.boolean().default(false),
      })
    )
    .default([]),
});

export async function getTodayApplicationCount(userId: string): Promise<number> {
  const admin = getSupabaseAdminClient();
  if (!admin) return 0;
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);

  const { count } = await admin
    .from("applications")
    .select("*", { count: "exact", head: true })
    .eq("user_id", userId)
    .in("application_status", ["Applied", "Applying", "Interview", "Offer Received"])
    .gte("submitted_at", startOfDay.toISOString());

  return count || 0;
}

function buildDeterministicTailoredPackage(
  resume: StructuredResume,
  job: JobRecord
): z.infer<typeof TailoredPackageSchema> {
  const name = resume.full_name || "Candidate";
  const topSkills = resume.skills.slice(0, 8);
  const tailoredSummary =
    resume.summary ||
    `${name} is a candidate with verified experience in ${topSkills.join(", ") || "software & operations"}, seeking to contribute as ${job.title} at ${job.company}.`;

  const coverLetter = [
    `Dear ${job.company} Hiring Team,`,
    "",
    `I am writing to express my interest in the ${job.title} position at ${job.company}. Based on my verified background${
      resume.previous_companies.length ? ` including work with ${resume.previous_companies.slice(0, 3).join(", ")}` : ""
    }, I bring practical experience across ${topSkills.join(", ") || "relevant core competencies"}.`,
    "",
    resume.experience[0]
      ? `In my role as ${resume.experience[0].role} at ${resume.experience[0].company}, I contributed to ${(resume.experience[0].highlights || [])[0] || "key team deliverables"}.`
      : `I am eager to apply my skills and problem-solving approach to support ${job.company}'s goals.`,
    "",
    `Thank you for your time and consideration.`,
    "",
    `Sincerely,`,
    name,
    [resume.email, resume.phone].filter(Boolean).join(" | "),
  ]
    .filter((l) => l !== undefined)
    .join("\n");

  const preparedAnswers: PreparedAnswer[] = [
    {
      question: "Why are you interested in this role?",
      answer: `My background in ${topSkills.slice(0, 4).join(", ") || "this domain"} aligns closely with the ${job.title} requirements at ${job.company}.`,
      requires_user_review: false,
    },
    {
      question: "Are you legally authorized to work in the job location or require visa sponsorship?",
      answer: "Requires user confirmation based on personal work authorization status.",
      requires_user_review: true,
    },
  ];

  return {
    tailored_summary: tailoredSummary,
    prioritized_skills: topSkills,
    recommendations: [
      `Highlight ${topSkills.slice(0, 3).join(", ") || "core role skills"} at the top of your summary.`,
      "Review the legal work-authorization question before submitting.",
    ],
    cover_letter: coverLetter,
    prepared_answers: preparedAnswers,
  };
}

export async function prepareApplicationForJob(params: {
  userId: string;
  jobId: string;
}): Promise<{ application: ApplicationRecord; created: boolean; usedAi: boolean }> {
  const admin = getSupabaseAdminClient();
  if (!admin) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is required to prepare applications.");
  }

  // Prevent duplicate application records for the same user + job
  const { data: existing } = await admin
    .from("applications")
    .select("*, job:jobs(*)")
    .eq("user_id", params.userId)
    .eq("job_id", params.jobId)
    .maybeSingle();

  if (existing) {
    return { application: existing as ApplicationRecord, created: false, usedAi: false };
  }

  const [{ data: job }, { data: resumeRow }, { data: prefsRow }, { data: profile }] =
    await Promise.all([
      admin.from("jobs").select("*").eq("id", params.jobId).single(),
      admin
        .from("resumes")
        .select("*")
        .eq("user_id", params.userId)
        .eq("is_primary", true)
        .maybeSingle(),
      admin.from("job_preferences").select("*").eq("user_id", params.userId).single(),
      admin.from("profiles").select("full_name, email, mobile").eq("id", params.userId).single(),
    ]);

  if (!job) throw new Error("Job listing not found.");
  if (job.status !== "active") {
    throw new Error(`This job is currently marked as ${job.status}.`);
  }

  const baseResume: StructuredResume = (resumeRow?.structured_resume as StructuredResume) || {
    full_name: profile?.full_name || "Candidate",
    email: profile?.email || "",
    phone: profile?.mobile || "",
    summary: "",
    skills: (prefsRow as JobPreferences | null)?.skills || [],
    experience: [],
    previous_companies: [],
    education: [],
    certifications: [],
    projects: [],
    achievements: [],
  };

  let pkg = buildDeterministicTailoredPackage(baseResume, job as JobRecord);
  let usedAi = false;

  const aiResult = await callAiJson(
    {
      userId: params.userId,
      operation: "prepare_application",
      temperature: 0.3,
      maxTokens: 2200,
      systemPrompt: `You are BENZWELL AI's truthful application preparation assistant.
Given a verified candidate resume JSON and a target job description, return valid JSON:
{
  "tailored_summary": string,
  "prioritized_skills": string[],
  "recommendations": string[],
  "cover_letter": string,
  "prepared_answers": [{ "question": string, "answer": string, "requires_user_review": boolean }]
}
CRITICAL RULES:
1. NEVER fabricate companies, job titles, degrees, certifications, skills, or metrics not in the candidate's verified resume.
2. Reorder and emphasize ONLY real verified skills and experiences relevant to the job.
3. For any legal eligibility, work authorization, sponsorship, or demographic question, set "requires_user_review": true and do not invent a legal answer.`,
      userPrompt: `VERIFIED RESUME:\n${JSON.stringify(baseResume)}\n\nTARGET JOB:\nTitle: ${job.title}\nCompany: ${job.company}\nLocation: ${job.location}\nDescription:\n${(job.description || "").slice(0, 4000)}`,
    },
    TailoredPackageSchema
  );

  if (aiResult.ok && aiResult.data) {
    pkg = aiResult.data;
    usedAi = true;
  }

  // Merge tailored summary & prioritized skills while preserving 100% of verified history
  const tailoredResume: StructuredResume = {
    ...baseResume,
    summary: pkg.tailored_summary,
    skills: Array.from(new Set([...pkg.prioritized_skills, ...baseResume.skills])).filter((s) =>
      baseResume.skills.some((b) => b.toLowerCase() === s.toLowerCase()) || baseResume.skills.length === 0
    ),
  };

  const markdown = renderResumeMarkdown(tailoredResume);
  const pdfBuffer = await generateResumePdfBuffer(tailoredResume);
  const versionStoragePath = `${params.userId}/${job.id}-${Date.now()}.pdf`;

  await ensurePrivateBucketExists("resume-versions");
  await admin.storage.from("resume-versions").upload(versionStoragePath, pdfBuffer, {
    contentType: "application/pdf",
    upsert: true,
  });

  const { data: versionRow } = await admin
    .from("resume_versions")
    .insert({
      user_id: params.userId,
      base_resume_id: resumeRow?.id ?? null,
      job_id: job.id,
      title: `${job.title} — ${job.company}`,
      structured_resume: tailoredResume,
      rendered_markdown: markdown,
      recommendations: pkg.recommendations,
      storage_path: versionStoragePath,
    })
    .select("id")
    .single();

  const prefs = prefsRow as JobPreferences | null;
  const needsReview =
    !prefs?.auto_apply_enabled ||
    job.application_method === "external_redirect" ||
    pkg.prepared_answers.some((a) => a.requires_user_review);

  const initialStatus: ApplicationStatus = needsReview ? "Awaiting Approval" : "Ready to Apply";

  const { data: appRow, error: appErr } = await admin
    .from("applications")
    .insert({
      user_id: params.userId,
      job_id: job.id,
      resume_version_id: versionRow?.id ?? null,
      resume_version_path: versionStoragePath,
      cover_letter: pkg.cover_letter,
      prepared_answers: pkg.prepared_answers,
      application_status: initialStatus,
      submission_method: job.application_method,
    })
    .select("*, job:jobs(*)")
    .single();

  if (appErr || !appRow) {
    throw new Error(appErr?.message || "Failed to create application record.");
  }

  await admin.from("application_logs").insert({
    application_id: appRow.id,
    user_id: params.userId,
    event: "application.prepared",
    details: {
      usedAi,
      initialStatus,
      resumeVersionPath: versionStoragePath,
      recommendations: pkg.recommendations,
    },
  });

  await writeAuditLog({
    userId: params.userId,
    action: "application.prepared",
    resourceType: "application",
    resourceId: appRow.id,
    metadata: { jobId: job.id, company: job.company, status: initialStatus },
  });

  return { application: appRow as ApplicationRecord, created: true, usedAi };
}
