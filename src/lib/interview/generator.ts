import type { SupabaseClient } from "@supabase/supabase-js";
import { callAiJson } from "@/lib/ai/router";
import { sendInterviewCoachNotification } from "@/lib/telegram/service";
import type {
  InterviewDifficulty,
  InterviewPreparationRecord,
  InterviewQuestionCategory,
  InterviewQuestionRecord,
  StructuredResume,
} from "@/types/database";
import { researchCompanyIntelligence } from "./company-intelligence";
import {
  GeneratedQuestionsEnvelopeSchema,
  INTERVIEW_CATEGORIES,
  loadSuperadminInterviewConfig,
} from "./types";

function summarizeResumeTruthfully(resume: StructuredResume | null): {
  summaryText: string;
  hasRichExperience: boolean;
  skills: string[];
  roles: string[];
  projects: string[];
} {
  if (!resume) {
    return {
      summaryText: "No parsed resume uploaded yet.",
      hasRichExperience: false,
      skills: [],
      roles: [],
      projects: [],
    };
  }
  const skills = (resume.skills || []).filter(Boolean).slice(0, 15);
  const roles = (resume.experience || [])
    .map((e) => `${e.role} at ${e.company} (${e.duration})`)
    .slice(0, 5);
  const projects = (resume.projects || [])
    .map((p) => `${p.name}: ${(p.technologies || []).join(", ")}`)
    .slice(0, 5);
  const edu = (resume.education || [])
    .map((e) => `${e.degree}${e.field ? ` in ${e.field}` : ""} (${e.institution})`)
    .slice(0, 3);
  const certs = (resume.certifications || []).slice(0, 5);

  const lines = [
    resume.summary ? `Summary: ${resume.summary}` : "",
    skills.length ? `Verified Skills: ${skills.join(", ")}` : "Verified Skills: None listed",
    roles.length ? `Verified Work Experience:\n- ${roles.join("\n- ")}` : "Verified Work Experience: None listed",
    projects.length ? `Verified Projects:\n- ${projects.join("\n- ")}` : "Verified Projects: None listed",
    edu.length ? `Verified Education: ${edu.join("; ")}` : "",
    certs.length ? `Verified Certifications: ${certs.join(", ")}` : "",
  ].filter(Boolean);

  return {
    summaryText: lines.join("\n"),
    hasRichExperience: roles.length > 0 || projects.length > 0,
    skills,
    roles,
    projects,
  };
}

function buildFallbackQuestionSet(params: {
  companyName: string;
  jobTitle: string;
  difficulty: InterviewDifficulty;
  requiredSkills: string[];
  resume: StructuredResume | null;
  categories: InterviewQuestionCategory[];
  count: number;
  focusWeaknesses?: string[];
}) {
  const truth = summarizeResumeTruthfully(params.resume);
  const targetSkills = Array.from(
    new Set([
      ...(params.focusWeaknesses || []),
      ...params.requiredSkills,
      ...truth.skills,
    ])
  ).filter(Boolean);
  const primarySkill = targetSkills[0] || params.jobTitle;
  const secondarySkill = targetSkills[1] || targetSkills[0] || "problem solving";
  const topExp = truth.roles[0] || truth.projects[0] || "";
  const noExp = !truth.hasRichExperience;

  const bank: Array<{
    category: InterviewQuestionCategory;
    question_text: string;
    skill_evaluated: string;
    why_it_matters: string;
    suggested_structure: string;
    relevant_resume_experience: string;
    sample_answer: string;
    needs_user_context: boolean;
    context_prompt: string | null;
  }> = [
    {
      category: "technical",
      question_text: `In the context of ${params.jobTitle} at ${params.companyName}, explain how you have designed, debugged, or applied ${primarySkill} in production or project work (${params.difficulty} level).`,
      skill_evaluated: primarySkill,
      why_it_matters: `Assesses practical depth in ${primarySkill}, directly required for ${params.jobTitle}.`,
      suggested_structure: "Context -> Architecture / Approach -> Key Trade-offs -> Measurable Outcome",
      relevant_resume_experience: topExp || (truth.skills.length ? `Listed skill: ${truth.skills.slice(0, 4).join(", ")}` : "Not yet detailed in resume"),
      sample_answer: topExp
        ? `Based on my work in ${topExp}, I applied ${primarySkill} by breaking requirements into modular components, validating edge cases, and verifying output reliability before deployment.`
        : `I have foundational familiarity with ${primarySkill}. To give a stronger role-specific example, I should walk interviewers through concrete coursework or personal projects where I applied ${primarySkill}.`,
      needs_user_context: noExp,
      context_prompt: noExp
        ? `Your resume does not yet include detailed ${primarySkill} project metrics—add 1-2 examples you practiced or built.`
        : null,
    },
    {
      category: "behavioral",
      question_text: `Tell me about a challenging technical or cross-functional obstacle you encountered while working with ${secondarySkill}. How did you resolve it?`,
      skill_evaluated: "Problem Ownership & STAR Communication",
      why_it_matters: "Tests ownership, structured thinking, and communication under pressure.",
      suggested_structure: "STAR Method: Situation -> Task -> Action -> Result",
      relevant_resume_experience: topExp || "No prior role/project details on file yet",
      sample_answer: topExp
        ? `(Situation & Task) During ${topExp}, I needed to resolve an issue impacting delivery reliability. (Action) I isolated the root cause, documented trade-offs, and implemented a targeted fix. (Result) The workflow stabilized cleanly without regressions.`
        : `Add a real situation from your academic, internship, or work history—outline the Situation, your specific Task, Actions you took personally, and the measurable Result.`,
      needs_user_context: noExp,
      context_prompt: noExp
        ? "Please provide a specific situation from your experience so your STAR response highlights real outcomes."
        : null,
    },
    {
      category: "hr",
      question_text: `Why are you interested in the ${params.jobTitle} role at ${params.companyName}, and how does it fit your career trajectory?`,
      skill_evaluated: "Motivation & Role Alignment",
      why_it_matters: "Confirms genuine interest, preparation depth, and alignment with the team's goals.",
      suggested_structure: "Current Background -> Why This Role -> Why This Company -> Value You Bring",
      relevant_resume_experience: truth.roles.slice(0, 2).join("; ") || truth.skills.slice(0, 4).join(", ") || "Profile summary",
      sample_answer: `My background across ${truth.skills.slice(0, 4).join(", ") || "relevant technologies"} aligns closely with the ${params.jobTitle} responsibilities at ${params.companyName}, and I want to contribute directly to solving real user problems in this domain.`,
      needs_user_context: false,
      context_prompt: null,
    },
    {
      category: "role",
      question_text: `If you joined ${params.companyName} as a ${params.jobTitle}, how would you approach onboarding and delivering value during your first 60 days?`,
      skill_evaluated: "Role Readiness & Execution Planning",
      why_it_matters: "Shows practical execution instincts, prioritization, and collaboration style.",
      suggested_structure: "Days 1-15: Learn & Audit -> Days 16-30: Small Wins -> Days 31-60: Core Ownership",
      relevant_resume_experience: topExp || "Candidate skills and adaptability",
      sample_answer: `In my first 30 days I would study ${params.companyName}'s architecture, documentation, and team workflows, ship scoped improvements using ${primarySkill}, and align closely with stakeholders on key priorities for month two.`,
      needs_user_context: false,
      context_prompt: null,
    },
    {
      category: "company",
      question_text: `Based on what you know about ${params.companyName}, which aspect of their product or mission resonates most with your skills in ${primarySkill}?`,
      skill_evaluated: "Company Research & Product Awareness",
      why_it_matters: "Separates prepared candidates who researched the employer from generic applicants.",
      suggested_structure: "Observed Company Focus -> Relevant Skill Connection -> Practical Contribution",
      relevant_resume_experience: truth.skills.slice(0, 4).join(", ") || "General background",
      sample_answer: `From reviewing ${params.companyName}'s public overview and the ${params.jobTitle} posting, my experience in ${primarySkill} aligns well with supporting reliable, user-focused product delivery.`,
      needs_user_context: false,
      context_prompt: null,
    },
    {
      category: "situational",
      question_text: `Suppose an urgent bug or deadline conflict arises right before a release for ${params.jobTitle}. How do you prioritize and communicate trade-offs?`,
      skill_evaluated: "Prioritization & Decision Making",
      why_it_matters: "Evaluates calm judgment under realistic workplace trade-offs.",
      suggested_structure: "Assess Impact -> Triage Options -> Communicate Transparently -> Follow Through",
      relevant_resume_experience: topExp || "Team & deadline accountability",
      sample_answer: `I would first quantify severity and user impact, communicate clear options (fix vs. scope rollback) to stakeholders early, resolve the critical path cleanly, and document preventative follow-up checks.`,
      needs_user_context: noExp,
      context_prompt: noExp ? "Add an example of handling competing priorities if available." : null,
    },
    {
      category: "problem_solving",
      question_text: `Walk through how you troubleshoot an unfamiliar issue involving ${secondarySkill} when documentation or logs are incomplete.`,
      skill_evaluated: "Analytical Debugging & Systems Thinking",
      why_it_matters: "Measures structured debugging discipline rather than memorization.",
      suggested_structure: "Reproduce -> Isolate Variables -> Verify Hypotheses -> Fix & Guard",
      relevant_resume_experience: truth.projects[0] || topExp || "Analytical approach",
      sample_answer: `I start by reproducing the symptom deterministically, checking recent changes and system boundaries around ${secondarySkill}, isolating inputs to narrow root cause, and adding tests so it stays resolved.`,
      needs_user_context: false,
      context_prompt: null,
    },
    {
      category: "experience",
      question_text: topExp
        ? `Looking at your experience (${topExp}), what architectural or workflow decision would you refine today with hindsight?`
        : `Which past project, academic build, or technical skill best demonstrates your readiness for ${params.jobTitle}?`,
      skill_evaluated: "Self-Reflection & Experience Depth",
      why_it_matters: "Reveals growth mindset and ownership beyond bullet points.",
      suggested_structure: "Context -> Original Choice -> Lessons Learned -> Concrete Improvement",
      relevant_resume_experience: topExp || "Requires additional candidate context",
      sample_answer: topExp
        ? `Reflecting on ${topExp}, I would strengthen automated validation and clearer interface boundaries earlier to reduce iteration cycles later.`
        : `Add a project or experience you have worked on personally—focus on the problem solved, tools used, and what you improved over time.`,
      needs_user_context: noExp,
      context_prompt: noExp
        ? "Your uploaded resume does not list specific work experience or project details yet—add your own context here."
        : null,
    },
    {
      category: "communication",
      question_text: `Explain a complex concept from ${primarySkill} to a non-technical stakeholder without using heavy jargon.`,
      skill_evaluated: "Clarity & Cross-Functional Communication",
      why_it_matters: "Great specialists translate complexity into clear decisions for teams.",
      suggested_structure: "Core Analogy -> Why It Matters to Users/Business -> Concrete Example",
      relevant_resume_experience: truth.skills.slice(0, 3).join(", ") || primarySkill,
      sample_answer: `I frame ${primarySkill} around the outcome it unlocks—reliability, speed, or safety—using a concise real-world analogy and tying back to what the stakeholder needs to decide.`,
      needs_user_context: false,
      context_prompt: null,
    },
    {
      category: "leadership",
      question_text: `Describe a time you stepped up to guide peers, resolve disagreement, or improve a team process—even without formal authority.`,
      skill_evaluated: "Initiative & Collaborative Leadership",
      why_it_matters: "Assesses mentorship, empathy, and proactive teamwork.",
      suggested_structure: "STAR Method: Situation -> Task -> Action -> Result",
      relevant_resume_experience: topExp || "Peer collaboration context",
      sample_answer: topExp
        ? `While working on ${topExp}, I facilitated an alignment discussion to compare concrete pros and cons, documented the agreed approach, and helped the team move forward smoothly.`
        : `Share a real group project or workplace collaboration example highlighting how you listened, aligned viewpoints, and contributed to a shared result.`,
      needs_user_context: noExp,
      context_prompt: noExp
        ? "Provide an example of teamwork, peer mentoring, or initiative from your background."
        : null,
    },
  ];

  // Prioritize requested categories while honoring requested question count
  const desiredCats = params.categories.length > 0 ? params.categories : [...INTERVIEW_CATEGORIES];
  const selected: typeof bank = [];
  for (let i = 0; i < params.count; i++) {
    const targetCat = desiredCats[i % desiredCats.length];
    const template = bank.find((b) => b.category === targetCat) || bank[i % bank.length];
    selected.push({
      ...template,
      // Vary index-based technical skill across multiple technical items
      ...(template.category === "technical" && targetSkills[i % Math.max(1, targetSkills.length)]
        ? {
            skill_evaluated: targetSkills[i % Math.max(1, targetSkills.length)],
          }
        : {}),
    });
  }

  return selected;
}

export async function generatePersonalizedInterviewQuestions(params: {
  userId: string;
  companyName: string;
  jobTitle: string;
  jobDescription?: string;
  requiredSkills?: string[];
  difficulty: InterviewDifficulty;
  resume: StructuredResume | null;
  categories?: InterviewQuestionCategory[];
  count: number;
  focusWeaknesses?: string[];
}): Promise<{
  questions: Array<{
    category: InterviewQuestionCategory;
    difficulty: InterviewDifficulty;
    question_text: string;
    skill_evaluated: string;
    why_it_matters: string;
    suggested_structure: string;
    relevant_resume_experience: string;
    sample_answer: string;
    needs_user_context: boolean;
    context_prompt: string | null;
  }>;
  usedAi: boolean;
  aiError?: string;
}> {
  const count = Math.min(35, Math.max(1, params.count));
  const categories = params.categories?.length ? params.categories : [...INTERVIEW_CATEGORIES];
  const truth = summarizeResumeTruthfully(params.resume);

  const aiRes = await callAiJson(
    {
      userId: params.userId,
      operation: "job_analysis_interview_questions",
      temperature: 0.35,
      maxTokens: 3200,
      systemPrompt: `You are BENZWELL AI's Interview Coach. Generate personalized, role-accurate interview questions and truthful sample answers.
CRITICAL ANTI-FABRICATION RULES:
1. NEVER invent degrees, projects, employers, certifications, achievements, or skills not present in VERIFIED_RESUME.
2. When VERIFIED_RESUME lacks experience/projects for a question, set "needs_user_context": true and ask the user in "context_prompt" to add real context, and phrase "sample_answer" as a structural template without claiming fake employment.
3. Return valid JSON matching: { "questions": [{ category, question_text, skill_evaluated, why_it_matters, suggested_structure, relevant_resume_experience, sample_answer, needs_user_context, context_prompt }] }.`,
      userPrompt: `TARGET ROLE: ${params.jobTitle} at ${params.companyName}
DIFFICULTY: ${params.difficulty}
QUESTION COUNT NEEDED: ${count}
PREFERRED CATEGORIES: ${categories.join(", ")}
${params.focusWeaknesses?.length ? `WEAK AREAS TO TARGET: ${params.focusWeaknesses.join(", ")}` : ""}
REQUIRED JOB SKILLS: ${(params.requiredSkills || []).join(", ") || "See description"}
JOB DESCRIPTION:
${(params.jobDescription || "No extended description provided.").slice(0, 3500)}

VERIFIED_RESUME:
${truth.summaryText}`,
    },
    GeneratedQuestionsEnvelopeSchema
  );

  const fallback = buildFallbackQuestionSet({
    companyName: params.companyName,
    jobTitle: params.jobTitle,
    difficulty: params.difficulty,
    requiredSkills: params.requiredSkills || [],
    resume: params.resume,
    categories,
    count,
    focusWeaknesses: params.focusWeaknesses,
  });

  if (!aiRes.ok || !aiRes.data?.questions?.length) {
    return {
      questions: fallback.map((q) => ({ ...q, difficulty: params.difficulty })),
      usedAi: false,
      aiError: aiRes.error,
    };
  }

  const aiQuestions = aiRes.data.questions.slice(0, count).map((q) => ({
    category: q.category,
    difficulty: params.difficulty,
    question_text: q.question_text,
    skill_evaluated: q.skill_evaluated,
    why_it_matters: q.why_it_matters,
    suggested_structure: q.suggested_structure,
    relevant_resume_experience: q.relevant_resume_experience || "",
    sample_answer: q.sample_answer,
    needs_user_context: Boolean(q.needs_user_context),
    context_prompt: q.context_prompt ?? null,
  }));

  // Top up from deterministic grounded questions if AI returned fewer than requested
  while (aiQuestions.length < count) {
    const idx = aiQuestions.length;
    aiQuestions.push({ ...fallback[idx % fallback.length], difficulty: params.difficulty });
  }

  return {
    questions: aiQuestions,
    usedAi: true,
  };
}

/**
 * Generates (or returns existing) Interview Preparation Kit for a user + job.
 * Respects Superadmin toggles, user preferences, prevents duplicate kits for `(userId, jobId)`,
 * and optionally delivers a concise Telegram notification without leaking private resume data.
 */
export async function ensureInterviewPreparationForJob(params: {
  admin: SupabaseClient;
  userId: string;
  jobId?: string | null;
  applicationId?: string | null;
  companyName?: string;
  companyWebsite?: string | null;
  jobTitle?: string;
  location?: string | null;
  jobDescription?: string;
  requiredSkills?: string[];
  difficulty?: InterviewDifficulty;
  questionCount?: number;
  categories?: InterviewQuestionCategory[];
  generationSource?: "manual" | "auto_discovery" | "auto_application";
  sendTelegramNotification?: boolean;
}): Promise<{
  created: boolean;
  skippedReason?: string;
  preparation: InterviewPreparationRecord | null;
  questions: InterviewQuestionRecord[];
}> {
  const adminCfg = await loadSuperadminInterviewConfig(params.admin);
  if (!adminCfg.enabled) {
    return {
      created: false,
      skippedReason: "Interview Coach is currently disabled by Superadmin.",
      preparation: null,
      questions: [],
    };
  }

  const source = params.generationSource || "manual";
  if (source !== "manual" && !adminCfg.auto_prep_enabled) {
    return {
      created: false,
      skippedReason: "Automatic interview preparation is paused by Superadmin.",
      preparation: null,
      questions: [],
    };
  }

  // Prevent duplicate preparation kits for the same user + job
  if (params.jobId) {
    const { data: existing } = await params.admin
      .from("interview_preparations")
      .select("*")
      .eq("user_id", params.userId)
      .eq("job_id", params.jobId)
      .maybeSingle();

    if (existing) {
      const { data: existingQs } = await params.admin
        .from("interview_questions")
        .select("*")
        .eq("preparation_id", existing.id)
        .order("order_index", { ascending: true });
      return {
        created: false,
        preparation: existing as InterviewPreparationRecord,
        questions: (existingQs || []) as InterviewQuestionRecord[],
      };
    }
  }

  // Check user preferences for automated triggers
  const { data: userSettings } = await params.admin
    .from("interview_settings")
    .select("*")
    .eq("user_id", params.userId)
    .maybeSingle();

  if (source === "auto_discovery" && userSettings?.auto_kit_on_discovery === false) {
    return {
      created: false,
      skippedReason: "User disabled automatic interview preparation on discovery.",
      preparation: null,
      questions: [],
    };
  }
  if (source === "auto_application" && userSettings?.auto_kit_on_application === false) {
    return {
      created: false,
      skippedReason: "User disabled automatic interview preparation on application.",
      preparation: null,
      questions: [],
    };
  }

  // Fetch job record if jobId provided and fields omitted
  let companyName = params.companyName || "";
  let companyWebsite = params.companyWebsite || null;
  let jobTitle = params.jobTitle || "";
  let location = params.location || null;
  let description = params.jobDescription || "";
  let requiredSkills = params.requiredSkills || [];

  if (params.jobId) {
    const { data: jobRow } = await params.admin
      .from("jobs")
      .select("*")
      .eq("id", params.jobId)
      .maybeSingle();
    if (jobRow) {
      companyName = companyName || jobRow.company;
      companyWebsite = companyWebsite || jobRow.company_website;
      jobTitle = jobTitle || jobRow.title;
      location = location || jobRow.location;
      description = description || jobRow.description || "";
      requiredSkills = requiredSkills.length > 0 ? requiredSkills : jobRow.requirements || [];
    }
  }

  if (!companyName || !jobTitle) {
    throw new Error("Company name and job title are required to generate an interview kit.");
  }

  // Retrieve user's primary or latest resume
  const { data: resumeRows } = await params.admin
    .from("resumes")
    .select("id, structured_resume, is_primary")
    .eq("user_id", params.userId)
    .order("is_primary", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(1);

  const resumeRow = resumeRows?.[0] || null;
  const resume = (resumeRow?.structured_resume || null) as StructuredResume | null;
  const difficulty: InterviewDifficulty =
    params.difficulty ||
    (userSettings?.preferred_difficulty as InterviewDifficulty | undefined) ||
    "Intermediate";

  const requestedCount =
    params.questionCount ??
    userSettings?.default_question_count ??
    adminCfg.default_question_count ??
    10;
  const cappedCount = Math.min(adminCfg.max_question_count || 35, Math.max(3, requestedCount));

  const [companyIntelligence, qGen] = await Promise.all([
    researchCompanyIntelligence({
      admin: params.admin,
      userId: params.userId,
      companyName,
      companyWebsite,
      jobTitle,
      jobDescription: description,
      requiredSkills,
    }),
    generatePersonalizedInterviewQuestions({
      userId: params.userId,
      companyName,
      jobTitle,
      jobDescription: description,
      requiredSkills,
      difficulty,
      resume,
      categories: params.categories,
      count: cappedCount,
    }),
  ]);

  const { data: insertedPrep, error: prepErr } = await params.admin
    .from("interview_preparations")
    .insert({
      user_id: params.userId,
      job_id: params.jobId ?? null,
      application_id: params.applicationId ?? null,
      resume_id: resumeRow?.id ?? null,
      company_name: companyName,
      job_title: jobTitle,
      location,
      difficulty,
      generation_source: source,
      status: "ready",
      company_intelligence: companyIntelligence,
      role_analysis: {
        required_skills: requiredSkills.slice(0, 15),
        used_ai: qGen.usedAi,
        ai_fallback_note: qGen.aiError || null,
        resume_attached: Boolean(resumeRow),
      },
      question_count: qGen.questions.length,
    })
    .select("*")
    .single();

  if (prepErr || !insertedPrep) {
    // Handle concurrent duplicate race gracefully
    if (params.jobId && prepErr?.code === "23505") {
      const { data: raced } = await params.admin
        .from("interview_preparations")
        .select("*")
        .eq("user_id", params.userId)
        .eq("job_id", params.jobId)
        .single();
      const { data: racedQs } = await params.admin
        .from("interview_questions")
        .select("*")
        .eq("preparation_id", raced.id)
        .order("order_index", { ascending: true });
      return {
        created: false,
        preparation: raced as InterviewPreparationRecord,
        questions: (racedQs || []) as InterviewQuestionRecord[],
      };
    }
    throw new Error(prepErr?.message || "Failed to save interview preparation kit.");
  }

  const questionRowsPayload = qGen.questions.map((q, idx) => ({
    user_id: params.userId,
    preparation_id: insertedPrep.id,
    order_index: idx,
    category: q.category,
    difficulty: q.difficulty,
    question_text: q.question_text,
    skill_evaluated: q.skill_evaluated,
    why_it_matters: q.why_it_matters,
    suggested_structure: q.suggested_structure,
    relevant_resume_experience: q.relevant_resume_experience,
    sample_answer: q.sample_answer,
    needs_user_context: q.needs_user_context,
    context_prompt: q.context_prompt,
  }));

  const { data: savedQuestions } = await params.admin
    .from("interview_questions")
    .insert(questionRowsPayload)
    .select("*")
    .order("order_index", { ascending: true });

  // Notify via Telegram when enabled
  const shouldNotify =
    params.sendTelegramNotification !== false &&
    adminCfg.telegram_notifications_enabled &&
    userSettings?.telegram_notifications_enabled !== false;

  if (shouldNotify) {
    const tgRes = await sendInterviewCoachNotification({
      admin: params.admin,
      userId: params.userId,
      type: "kit_ready",
      payload: {
        companyName,
        jobTitle,
        questionCount: qGen.questions.length,
        difficulty,
      },
    });
    if (tgRes.ok) {
      await params.admin
        .from("interview_preparations")
        .update({ notified_at: new Date().toISOString() })
        .eq("id", insertedPrep.id);
    }
  }

  return {
    created: true,
    preparation: insertedPrep as InterviewPreparationRecord,
    questions: (savedQuestions || []) as InterviewQuestionRecord[],
  };
}
