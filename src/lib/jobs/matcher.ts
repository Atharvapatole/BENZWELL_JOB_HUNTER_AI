import type { JobPreferences, JobRecord, StructuredResume } from "@/types/database";

export interface MatchComputationResult {
  match_score: number;
  skills_score: number;
  experience_score: number;
  education_score: number;
  location_score: number;
  salary_score: number;
  is_dream_company: boolean;
  matched_skills: string[];
  missing_skills: string[];
  match_explanation: string;
}

const EXPERIENCE_RANK: Record<string, number> = {
  internship: 0,
  fresher: 1,
  "entry level": 1,
  junior: 2,
  "mid-level": 3,
  mid: 3,
  senior: 4,
  lead: 5,
  manager: 5,
  executive: 6,
};

function inferJobExperienceRank(job: Pick<JobRecord, "title" | "experience" | "description">): number | null {
  const hay = `${job.title} ${job.experience || ""}`.toLowerCase();
  if (hay.includes("intern")) return 0;
  if (hay.includes("fresher") || hay.includes("entry") || hay.includes("graduate")) return 1;
  if (hay.includes("junior") || hay.includes("jr.")) return 2;
  if (hay.includes("principal") || hay.includes("staff") || hay.includes("director") || hay.includes("vp")) return 6;
  if (hay.includes("lead") || hay.includes("manager")) return 5;
  if (hay.includes("senior") || hay.includes("sr.")) return 4;
  return null;
}

function computeFreshnessBonus(postedAt?: string | null): number {
  if (!postedAt) return 1;
  const postedMs = new Date(postedAt).getTime();
  if (Number.isNaN(postedMs)) return 1;
  const ageDays = (Date.now() - postedMs) / (1000 * 60 * 60 * 24);
  if (ageDays <= 3) return 4;
  if (ageDays <= 7) return 2;
  if (ageDays <= 14) return 1;
  return 0;
}

export function scoreJobMatch(params: {
  job: Pick<
    JobRecord,
    | "title"
    | "company"
    | "description"
    | "requirements"
    | "location"
    | "is_remote"
    | "salary_min"
    | "salary_max"
    | "job_type"
    | "experience"
  > & { posted_at?: string | null };
  resume: StructuredResume | null;
  preferences: Partial<JobPreferences>;
}): MatchComputationResult {
  const { job, resume, preferences } = params;
  const jobText = `${job.title} ${job.description} ${(job.requirements || []).join(" ")}`.toLowerCase();

  // 1. Skills & Title match
  const candidateSkills = Array.from(
    new Set([
      ...(resume?.skills || []),
      ...(preferences.skills || []),
      ...(preferences.job_titles || []),
    ])
  ).filter((s) => s.trim().length > 1);

  const matchedSkills: string[] = [];
  const missingSkills: string[] = [];

  for (const sk of candidateSkills) {
    if (jobText.includes(sk.toLowerCase())) {
      matchedSkills.push(sk);
    }
  }

  for (const req of job.requirements || []) {
    const clean = req.trim();
    if (
      clean &&
      !candidateSkills.some((c) => c.toLowerCase() === clean.toLowerCase()) &&
      !missingSkills.includes(clean)
    ) {
      missingSkills.push(clean);
    }
  }

  let skillsScore = 50;
  if (candidateSkills.length > 0) {
    const ratio = matchedSkills.length / Math.min(candidateSkills.length, 8);
    skillsScore = Math.min(100, Math.round(30 + ratio * 70));
  }

  const titleMatch = (preferences.job_titles || []).some((t) =>
    job.title.toLowerCase().includes(t.toLowerCase())
  );
  if (titleMatch) {
    skillsScore = Math.min(100, skillsScore + 15);
  }

  // 2. Experience match
  const userExpRank =
    EXPERIENCE_RANK[(preferences.experience_level || "mid-level").toLowerCase()] ?? 3;
  const jobExpRank = inferJobExperienceRank(job);
  let experienceScore = 85;
  if (jobExpRank !== null) {
    const diff = Math.abs(userExpRank - jobExpRank);
    experienceScore = Math.max(35, 100 - diff * 18);
  }

  // 3. Education match
  const hasDegree = (resume?.education?.length || 0) > 0;
  const needsAdvancedDegree = /ph\.?d|doctorate|master'?s degree/i.test(job.description);
  let educationScore = hasDegree ? 92 : 78;
  if (needsAdvancedDegree && hasDegree) {
    const hasMasters = resume!.education.some((e) =>
      /master|m\.?s|m\.?tech|mba|phd/i.test(e.degree)
    );
    educationScore = hasMasters ? 98 : 75;
  }

  // 4. Location & remote match
  const prefRemote = preferences.remote_preference || "any";
  const prefLocations = preferences.preferred_locations || [];
  let locationScore = 80;
  if (prefRemote === "remote") {
    locationScore = job.is_remote || job.location.toLowerCase().includes("remote") ? 100 : 40;
  } else if (prefLocations.length > 0) {
    const locLower = job.location.toLowerCase();
    const locMatched = prefLocations.some(
      (l) =>
        (l.city && locLower.includes(l.city.toLowerCase())) ||
        (l.country && locLower.includes(l.country.toLowerCase())) ||
        (l.state && locLower.includes(l.state.toLowerCase()))
    );
    locationScore = locMatched ? 100 : job.is_remote ? 90 : 55;
  } else if (job.is_remote) {
    locationScore = 95;
  }

  // 5. Salary match (never reject or heavily penalize when undisclosed)
  let salaryScore = 85;
  if (
    preferences.minimum_salary &&
    job.salary_max &&
    job.salary_max < preferences.minimum_salary
  ) {
    salaryScore = preferences.salary_negotiable ? 65 : 40;
  } else if (
    preferences.minimum_salary &&
    job.salary_min &&
    job.salary_min >= preferences.minimum_salary
  ) {
    salaryScore = 100;
  }

  // 6. Dream company detection (priority signal only, never sacrifices role relevance)
  const companyLower = job.company.toLowerCase();
  const isDreamCompany = (preferences.dream_companies || []).some(
    (d) => d.trim() && companyLower.includes(d.trim().toLowerCase())
  );
  const isPriorityCompany = (preferences.priority_companies || []).some(
    (d) => d.trim() && companyLower.includes(d.trim().toLowerCase())
  );

  // Weighted composite relevance score
  const baseComposite =
    skillsScore * 0.45 +
    experienceScore * 0.2 +
    locationScore * 0.15 +
    educationScore * 0.1 +
    salaryScore * 0.1;

  const freshnessBonus = computeFreshnessBonus(job.posted_at);
  let composite = baseComposite + freshnessBonus;

  // Only apply dream company priority boost when the role itself meets baseline relevance
  if (isDreamCompany && baseComposite >= 45) composite += 4;
  if (isPriorityCompany && baseComposite >= 45) composite += 2;

  // Excluded company check
  const isExcluded = (preferences.excluded_companies || []).some(
    (ex) => ex.trim() && companyLower.includes(ex.trim().toLowerCase())
  );
  if (isExcluded) {
    composite = Math.min(composite, 15);
  }

  const finalScore = Math.max(0, Math.min(100, Math.round(composite)));

  const reasons: string[] = [];
  if (matchedSkills.length > 0) {
    reasons.push(`Matches ${matchedSkills.length} target skills (${matchedSkills.slice(0, 5).join(", ")})`);
  }
  if (titleMatch) {
    reasons.push(`Strong title alignment with ${job.title}`);
  }
  if (isDreamCompany) {
    reasons.push(`DREAM COMPANY priority opportunity (${job.company})`);
  }
  if (locationScore >= 90) {
    reasons.push(`Location/remote fit (${job.location})`);
  }
  if (freshnessBonus >= 3) {
    reasons.push(`Recently posted`);
  }
  if (isExcluded) {
    reasons.push(`Excluded company per user settings`);
  }
  if (reasons.length === 0) {
    reasons.push(`General role alignment (${skillsScore}% skill overlap)`);
  }

  return {
    match_score: finalScore,
    skills_score: skillsScore,
    experience_score: experienceScore,
    education_score: educationScore,
    location_score: locationScore,
    salary_score: salaryScore,
    is_dream_company: isDreamCompany,
    matched_skills: matchedSkills.slice(0, 12),
    missing_skills: missingSkills.slice(0, 8),
    match_explanation: reasons.join(". ") + ".",
  };
}
