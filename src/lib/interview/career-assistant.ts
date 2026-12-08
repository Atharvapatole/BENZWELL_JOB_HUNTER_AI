import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { callAiJson } from "@/lib/ai/router";
import { getLanguageSpec } from "@/lib/interview/languages";
import { buildDailyReportForUser } from "@/lib/telegram/service";
import { stripHtml } from "@/lib/utils";
import type { CareerAgentMessage, StructuredResume } from "@/types/database";

const CareerAssistantAiSchema = z.object({
  reply: z.string().min(8).max(2400),
  mood: z.enum(["success", "neutral", "thinking"]).default("neutral"),
  intent: z.string().default("career_guidance"),
  suggested_followups: z.array(z.string()).max(4).default([]),
  recommended_action: z
    .enum(["open_interview", "open_jobs", "open_applications", "open_resume", "run_scan"])
    .nullable()
    .optional(),
});

export interface CareerWorkspaceSnapshot {
  userName: string;
  hasResume: boolean;
  resumeFileName: string | null;
  resumeSkills: string[];
  resumeExperienceCount: number;
  resumeTopRoles: string[];
  targetCategories: string[];
  dreamCompanies: string[];
  priorityCompanies: string[];
  totalMatchedJobs: number;
  highMatchJobsCount: number;
  topMatches: Array<{
    jobId: string;
    title: string;
    company: string;
    location: string;
    matchScore: number;
    isDreamCompany: boolean;
    matchedSkills: string[];
    missingSkills: string[];
    explanation: string;
    applicationUrl: string;
    companyWebsite: string | null;
    rawContactHint: string | null;
  }>;
  missingSkillsSummary: Array<{ skill: string; frequency: number }>;
  hiringCompanies: Array<{
    company: string;
    openRoles: number;
    topScore: number;
    isDreamCompany: boolean;
    website: string | null;
  }>;
  applicationStats: {
    total: number;
    applied: number;
    awaitingApproval: number;
    prepared: number;
    manualRequired: number;
    failed: number;
  };
  recentApplications: Array<{
    title: string;
    company: string;
    status: string;
    updatedAt: string;
  }>;
  interviewStats: {
    completedSessions: number;
    averageScore: number;
    weakSkills: string[];
  };
  dailyReportPlainText: string;
}

export async function loadCareerWorkspaceSnapshot(params: {
  admin: SupabaseClient;
  userId: string;
}): Promise<CareerWorkspaceSnapshot> {
  const { admin, userId } = params;

  const [
    { data: profile },
    { data: resumeRows },
    { data: prefs },
    { data: matches },
    { data: apps },
    { data: progress },
    dailyHtml,
  ] = await Promise.all([
    admin.from("profiles").select("full_name").eq("id", userId).maybeSingle(),
    admin
      .from("resumes")
      .select("id, file_name, structured_resume, is_primary")
      .eq("user_id", userId)
      .order("is_primary", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(1),
    admin.from("job_preferences").select("*").eq("user_id", userId).maybeSingle(),
    admin
      .from("job_matches")
      .select("job_id, match_score, eligible, is_dream_company, matched_skills, missing_skills, match_explanation, job:jobs(id, title, company, location, application_url, company_website, raw_metadata)")
      .eq("user_id", userId)
      .order("match_score", { ascending: false })
      .limit(40),
    admin
      .from("applications")
      .select("application_status, updated_at, job:jobs(title, company)")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .limit(25),
    admin
      .from("interview_progress")
      .select("completed_sessions, average_score, weak_skills")
      .eq("user_id", userId)
      .maybeSingle(),
    buildDailyReportForUser(userId, admin).catch(() => ""),
  ]);

  const primaryResume = resumeRows?.[0] || null;
  const structured = (primaryResume?.structured_resume || null) as StructuredResume | null;

  const qualifyingMatches = (matches || []).filter(
    (m) => m.eligible !== false && Number(m.match_score || 0) >= 45
  );

  const missingFreq = new Map<string, number>();
  const companyMap = new Map<
    string,
    { openRoles: number; topScore: number; isDreamCompany: boolean; website: string | null }
  >();

  const topMatches = qualifyingMatches.slice(0, 12).map((m) => {
    const job = (m.job as unknown as {
      title?: string;
      company?: string;
      location?: string;
      application_url?: string;
      company_website?: string | null;
      raw_metadata?: Record<string, unknown> | null;
    } | null) || {};

    for (const ms of (m.missing_skills as string[] | undefined) || []) {
      const clean = String(ms).trim();
      if (clean) missingFreq.set(clean, (missingFreq.get(clean) || 0) + 1);
    }

    const compName = job.company || "Employer";
    const prevComp = companyMap.get(compName);
    const score = Number(m.match_score || 0);
    if (prevComp) {
      prevComp.openRoles += 1;
      prevComp.topScore = Math.max(prevComp.topScore, score);
      prevComp.isDreamCompany = prevComp.isDreamCompany || Boolean(m.is_dream_company);
      prevComp.website = prevComp.website || job.company_website || null;
    } else {
      companyMap.set(compName, {
        openRoles: 1,
        topScore: score,
        isDreamCompany: Boolean(m.is_dream_company),
        website: job.company_website || null,
      });
    }

    const rawMeta = job.raw_metadata || {};
    const contactEmail =
      typeof rawMeta.contact_email === "string"
        ? rawMeta.contact_email
        : typeof rawMeta.recruiter_email === "string"
          ? rawMeta.recruiter_email
          : null;

    return {
      jobId: String(m.job_id),
      title: job.title || "Open Role",
      company: compName,
      location: job.location || "Remote / Flexible",
      matchScore: score,
      isDreamCompany: Boolean(m.is_dream_company),
      matchedSkills: ((m.matched_skills as string[] | undefined) || []).slice(0, 8),
      missingSkills: ((m.missing_skills as string[] | undefined) || []).slice(0, 6),
      explanation: String(m.match_explanation || ""),
      applicationUrl: String(job.application_url || ""),
      companyWebsite: job.company_website || null,
      rawContactHint: contactEmail,
    };
  });

  // Also count companies across remaining matches
  for (const m of qualifyingMatches.slice(12)) {
    const job = (m.job as unknown as { company?: string; company_website?: string | null } | null) || {};
    const compName = job.company || "Employer";
    const prevComp = companyMap.get(compName);
    const score = Number(m.match_score || 0);
    if (prevComp) {
      prevComp.openRoles += 1;
      prevComp.topScore = Math.max(prevComp.topScore, score);
    } else {
      companyMap.set(compName, {
        openRoles: 1,
        topScore: score,
        isDreamCompany: Boolean(m.is_dream_company),
        website: job.company_website || null,
      });
    }
  }

  const missingSkillsSummary = Array.from(missingFreq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([skill, frequency]) => ({ skill, frequency }));

  const hiringCompanies = Array.from(companyMap.entries())
    .map(([company, info]) => ({ company, ...info }))
    .sort((a, b) => Number(b.isDreamCompany) - Number(a.isDreamCompany) || b.topScore - a.topScore)
    .slice(0, 10);

  const allApps = apps || [];
  const applicationStats = {
    total: allApps.length,
    applied: allApps.filter((a) => a.application_status === "Applied").length,
    awaitingApproval: allApps.filter((a) => a.application_status === "Awaiting Approval").length,
    prepared: allApps.filter((a) => ["Prepared", "Preparing", "Ready to Apply"].includes(a.application_status)).length,
    manualRequired: allApps.filter((a) => a.application_status === "Manual Action Required").length,
    failed: allApps.filter((a) => a.application_status === "Application Failed").length,
  };

  const recentApplications = allApps.slice(0, 8).map((a) => {
    const job = (a.job as unknown as { title?: string; company?: string } | null) || {};
    return {
      title: job.title || "Role",
      company: job.company || "Company",
      status: String(a.application_status),
      updatedAt: String(a.updated_at || ""),
    };
  });

  return {
    userName: profile?.full_name || "there",
    hasResume: Boolean(primaryResume),
    resumeFileName: primaryResume?.file_name || null,
    resumeSkills: (structured?.skills || []).slice(0, 20),
    resumeExperienceCount: structured?.experience?.length || 0,
    resumeTopRoles: (structured?.experience || []).map((e) => e.role).filter(Boolean).slice(0, 5),
    targetCategories: ((prefs?.job_categories as string[] | undefined) || []).slice(0, 8),
    dreamCompanies: ((prefs?.dream_companies as string[] | undefined) || []).slice(0, 10),
    priorityCompanies: ((prefs?.priority_companies as string[] | undefined) || []).slice(0, 10),
    totalMatchedJobs: qualifyingMatches.length,
    highMatchJobsCount: qualifyingMatches.filter((m) => Number(m.match_score || 0) >= 80).length,
    topMatches,
    missingSkillsSummary,
    hiringCompanies,
    applicationStats,
    recentApplications,
    interviewStats: {
      completedSessions: Number(progress?.completed_sessions || 0),
      averageScore: Number(progress?.average_score || 0),
      weakSkills: ((progress?.weak_skills as string[] | undefined) || []).slice(0, 6),
    },
    dailyReportPlainText: stripHtml(dailyHtml).slice(0, 1400),
  };
}

function buildDeterministicCareerReply(
  query: string,
  snapshot: CareerWorkspaceSnapshot
): {
  reply: string;
  mood: "success" | "neutral" | "thinking";
  intent: string;
  suggestedFollowups: string[];
  recommendedAction: string | null;
} {
  const q = query.toLowerCase();

  if (q.includes("recruiter") || q.includes("hiring manager") || q.includes("contact")) {
    const verifiedContacts = snapshot.topMatches.filter((m) => m.rawContactHint);
    const targetList = snapshot.hiringCompanies.slice(0, 5).map((c) => c.company);
    const intro =
      verifiedContacts.length > 0
        ? `I found ${verifiedContacts.length} verified contact hint(s) in your saved postings: ${verifiedContacts
            .map((v) => `${v.company} (${v.rawContactHint})`)
            .join(", ")}.`
        : `None of your current job listings include a public recruiter email address, and I never fabricate contact details.`;
    const nextHelp =
      targetList.length > 0
        ? `For your active employers (${targetList.join(", ")}), search for "Technical Recruiter" or "Engineering Manager" at each company alongside your direct job links.`
        : "Run a job scan or add Dream Companies first so I can track active employers for you.";
    return {
      reply: `${intro} ${nextHelp}`,
      mood: verifiedContacts.length > 0 ? "success" : "neutral",
      intent: "recruiter_intelligence",
      suggestedFollowups: [
        "Which companies are hiring?",
        "Show my strongest matching jobs",
      ],
      recommendedAction: "open_jobs",
    };
  }

  if (q.includes("missing") && q.includes("skill")) {
    if (snapshot.missingSkillsSummary.length === 0) {
      return {
        reply: snapshot.totalMatchedJobs
          ? "Across your current matched jobs, no recurring missing skills were flagged yet."
          : "I need matched job listings first to compare required skills against your resume. Try scanning jobs now!",
        mood: "neutral",
        intent: "missing_skills",
        suggestedFollowups: ["Find jobs matching my resume", "Improve my resume for this job"],
        recommendedAction: snapshot.totalMatchedJobs ? null : "run_scan",
      };
    }
    const topMissing = snapshot.missingSkillsSummary
      .slice(0, 5)
      .map((s) => `${s.skill} (${s.frequency} job(s))`)
      .join(", ");
    return {
      reply: `Based on your ${snapshot.totalMatchedJobs} matched roles vs. your resume (${snapshot.resumeSkills.slice(0, 6).join(", ")}), the top requested skills you can strengthen are: ${topMissing}.`,
      mood: "thinking",
      intent: "missing_skills",
      suggestedFollowups: [
        "Improve my resume for this job",
        "Prepare me for an interview",
      ],
      recommendedAction: "open_resume",
    };
  }

  if (q.includes("application") || q.includes("progress") || q.includes("applied")) {
    const s = snapshot.applicationStats;
    const recent = snapshot.recentApplications
      .slice(0, 3)
      .map((a) => `${a.title} at ${a.company} (${a.status})`)
      .join("; ");
    return {
      reply:
        s.total === 0
          ? "You have 0 applications tracked yet. Review your top matched jobs and click Prepare Application to build tailored materials."
          : `You have ${s.total} total application(s): ${s.applied} Applied, ${s.awaitingApproval} Awaiting Approval, ${s.prepared} Prepared, and ${s.manualRequired} Manual Action Required. Recent: ${recent}.`,
      mood: s.applied > 0 ? "success" : "neutral",
      intent: "application_progress",
      suggestedFollowups: ["Give me today's career report", "What are my strongest matching jobs?"],
      recommendedAction: "open_applications",
    };
  }

  if (q.includes("report") || q.includes("today")) {
    return {
      reply: snapshot.dailyReportPlainText
        ? `Here is today's career briefing: ${snapshot.totalMatchedJobs} matched jobs (${snapshot.highMatchJobsCount} at 80%+ fit), ${snapshot.applicationStats.applied} applied applications, and ${snapshot.interviewStats.completedSessions} completed interview mocks (avg ${snapshot.interviewStats.averageScore}/100).`
        : `Summary: ${snapshot.totalMatchedJobs} matched roles, ${snapshot.applicationStats.total} applications, ${snapshot.interviewStats.completedSessions} mock interviews completed.`,
      mood: "success",
      intent: "daily_report",
      suggestedFollowups: ["Show my application progress", "Start AI Interview Coach"],
      recommendedAction: null,
    };
  }

  if (q.includes("hiring") || q.includes("compan")) {
    if (snapshot.hiringCompanies.length === 0) {
      return {
        reply: "No hiring companies are loaded yet in your match feed. Click Find Jobs Matching My Resume to discover current openings.",
        mood: "neutral",
        intent: "hiring_companies",
        suggestedFollowups: ["Find jobs matching my resume"],
        recommendedAction: "run_scan",
      };
    }
    const list = snapshot.hiringCompanies
      .slice(0, 5)
      .map((c) => `${c.company} (${c.openRoles} role(s), top fit ${c.topScore}%${c.isDreamCompany ? ", Dream" : ""})`)
      .join("; ");
    return {
      reply: `Active employers matching your profile include: ${list}.`,
      mood: "success",
      intent: "hiring_companies",
      suggestedFollowups: ["Find recruiters for my target companies", "Prepare me for an interview"],
      recommendedAction: "open_jobs",
    };
  }

  if (q.includes("improve") && q.includes("resume")) {
    const top = snapshot.topMatches[0];
    if (!top || !snapshot.hasResume) {
      return {
        reply: snapshot.hasResume
          ? "Select or scan jobs first so I can highlight role-specific gaps against your resume."
          : "Upload your PDF or DOCX resume in Resume Studio first so I can tailor bullets using only your verified experience.",
        mood: "neutral",
        intent: "resume_improvement",
        suggestedFollowups: ["Find jobs matching my resume"],
        recommendedAction: "open_resume",
      };
    }
    return {
      reply: `For your top match (${top.title} at ${top.company}, ${top.matchScore}%), emphasize your verified skills in ${top.matchedSkills.slice(0, 4).join(", ") || "your core stack"} in your top bullet points. Note that the role also mentions ${top.missingSkills.slice(0, 3).join(", ") || "additional domain depth"} — add genuine projects you already built rather than inventing unverified keywords.`,
      mood: "thinking",
      intent: "resume_improvement",
      suggestedFollowups: ["Explain why this job matches my profile", "Prepare me for an interview"],
      recommendedAction: "open_resume",
    };
  }

  if (q.includes("why") && q.includes("match")) {
    const top = snapshot.topMatches[0];
    if (!top) {
      return {
        reply: "You have no matched jobs yet to explain. Run a job scan first!",
        mood: "neutral",
        intent: "explain_match",
        suggestedFollowups: ["Find jobs matching my resume"],
        recommendedAction: "run_scan",
      };
    }
    return {
      reply: `${top.title} at ${top.company} scored ${top.matchScore}% because of: ${top.explanation || `matched skills (${top.matchedSkills.join(", ")})`}. Missing skills noted: ${top.missingSkills.join(", ") || "None"}.`,
      mood: "success",
      intent: "explain_match",
      suggestedFollowups: ["Improve my resume for this job", "Prepare me for an interview"],
      recommendedAction: "open_jobs",
    };
  }

  if (q.includes("interview") || q.includes("prepare")) {
    const top = snapshot.topMatches[0];
    return {
      reply: top
        ? `Ready when you are! You have ${snapshot.interviewStats.completedSessions} completed practice sessions (avg ${snapshot.interviewStats.averageScore}/100). Switch to 3D Interview Coach mode above to start an interactive interview for ${top.title} at ${top.company}.`
        : "Switch to the 3D Interview Coach mode above to begin a realistic HR, Technical, Behavioral, or Managerial voice interview!",
      mood: "success",
      intent: "interview_prep",
      suggestedFollowups: ["What skills am I missing?"],
      recommendedAction: "open_interview",
    };
  }

  // Default: strongest matching jobs & career status
  if (snapshot.topMatches.length === 0) {
    return {
      reply: `Hello ${snapshot.userName}! ${snapshot.hasResume ? `Your resume (${snapshot.resumeFileName}) is ready with ${snapshot.resumeSkills.length} extracted skills.` : "Please upload your resume in Resume Studio first."} Trigger a job scan to discover real matching openings, or switch to Interview Coach to start practicing.`,
      mood: "neutral",
      intent: "overview",
      suggestedFollowups: [
        "Find jobs matching my resume",
        "Prepare me for an interview",
      ],
      recommendedAction: snapshot.hasResume ? "run_scan" : "open_resume",
    };
  }

  const top3 = snapshot.topMatches
    .slice(0, 3)
    .map((m) => `${m.title} at ${m.company} (${m.matchScore}%)`)
    .join("; ");
  return {
    reply: `Your strongest matching roles right now: ${top3}. Out of ${snapshot.totalMatchedJobs} qualifying matches, ${snapshot.highMatchJobsCount} score 80%+ against your resume.`,
    mood: "success",
    intent: "top_matches",
    suggestedFollowups: [
      "What skills am I missing?",
      "Show my application progress",
      "Prepare me for an interview",
    ],
    recommendedAction: "open_jobs",
  };
}

export async function processCareerAssistantQuery(params: {
  admin: SupabaseClient;
  userId: string;
  message: string;
  language?: string;
  history?: CareerAgentMessage[];
}): Promise<{
  assistantMessage: CareerAgentMessage;
  snapshot: CareerWorkspaceSnapshot;
  usedAi: boolean;
  providerError?: string;
}> {
  const snapshot = await loadCareerWorkspaceSnapshot({
    admin: params.admin,
    userId: params.userId,
  });

  const spec = getLanguageSpec(params.language || "en");
  const recentHistory = (params.history || [])
    .slice(-6)
    .map((m) => `${m.role.toUpperCase()}: ${m.text}`)
    .join("\n");

  const compactSnapshot = {
    userName: snapshot.userName,
    hasResume: snapshot.hasResume,
    resumeSkills: snapshot.resumeSkills.slice(0, 15),
    resumeTopRoles: snapshot.resumeTopRoles,
    dreamCompanies: snapshot.dreamCompanies,
    totalMatchedJobs: snapshot.totalMatchedJobs,
    highMatchJobsCount: snapshot.highMatchJobsCount,
    topMatches: snapshot.topMatches.slice(0, 6).map((m) => ({
      title: m.title,
      company: m.company,
      location: m.location,
      matchScore: m.matchScore,
      matchedSkills: m.matchedSkills,
      missingSkills: m.missingSkills,
      explanation: m.explanation,
      rawContactHint: m.rawContactHint,
    })),
    missingSkillsSummary: snapshot.missingSkillsSummary.slice(0, 6),
    hiringCompanies: snapshot.hiringCompanies.slice(0, 6),
    applicationStats: snapshot.applicationStats,
    recentApplications: snapshot.recentApplications.slice(0, 5),
    interviewStats: snapshot.interviewStats,
  };

  const aiRes = await callAiJson(
    {
      userId: params.userId,
      operation: "general_career_assistant",
      temperature: 0.35,
      maxTokens: 900,
      systemPrompt: `You are BENZWELL AI Career Agent, an intelligent, futuristic, concise 3D digital career companion.
Respond strictly in ${spec.label} (${spec.bcp47}) in natural spoken-friendly prose (no raw markdown tables or excessive asterisks, because your response will be spoken aloud by a 3D avatar with lip-sync).

STRICT ANTI-FABRICATION RULES:
1. Answer strictly from WORKSPACE_DATA below. NEVER invent job titles, company names, match percentages, application statuses, or recruiter emails/names.
2. If WORKSPACE_DATA shows 0 matched jobs or no resume or no recruiter contacts, state that clearly and recommend the appropriate next action.
3. Keep replies concise, practical, and motivating (2–5 crisp sentences).`,
      userPrompt: `RECENT CONVERSATION:
${recentHistory || "None"}

USER REQUEST:
${params.message.slice(0, 2000)}

WORKSPACE_DATA:
${JSON.stringify(compactSnapshot)}`,
    },
    CareerAssistantAiSchema
  );

  const fallback = buildDeterministicCareerReply(params.message, snapshot);
  const nowIso = new Date().toISOString();

  if (aiRes.ok && aiRes.data) {
    return {
      snapshot,
      usedAi: true,
      assistantMessage: {
        id: `agent-a-${Date.now()}`,
        role: "assistant",
        text: aiRes.data.reply,
        intent: aiRes.data.intent,
        mood: aiRes.data.mood,
        suggestedFollowups:
          aiRes.data.suggested_followups.length > 0
            ? aiRes.data.suggested_followups
            : fallback.suggestedFollowups,
        recommendedAction: aiRes.data.recommended_action ?? fallback.recommendedAction,
        dataUsed: [
          snapshot.hasResume ? "resume" : "no_resume",
          `${snapshot.totalMatchedJobs}_matches`,
          `${snapshot.applicationStats.total}_applications`,
        ],
        timestamp: nowIso,
      },
    };
  }

  return {
    snapshot,
    usedAi: false,
    providerError: aiRes.error,
    assistantMessage: {
      id: `agent-a-${Date.now()}`,
      role: "assistant",
      text: fallback.reply,
      intent: fallback.intent,
      mood: fallback.mood,
      suggestedFollowups: fallback.suggestedFollowups,
      recommendedAction: fallback.recommendedAction,
      dataUsed: [
        snapshot.hasResume ? "resume" : "no_resume",
        `${snapshot.totalMatchedJobs}_matches`,
        `${snapshot.applicationStats.total}_applications`,
      ],
      timestamp: nowIso,
    },
  };
}
