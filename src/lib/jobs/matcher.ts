import type {
  JobPreferences,
  JobRecord,
  MatchExplanationDetails,
  MatchTier,
  StructuredResume,
} from "@/types/database";
import { containsTermBoundary, extractJobSignals } from "./extractor";

export interface MatchingWeights {
  skills: number;
  title: number;
  experience: number;
  description: number;
  location: number;
  education: number;
  salary_employment: number;
}

export const DEFAULT_MATCHING_WEIGHTS: MatchingWeights = {
  skills: 30,
  title: 20,
  experience: 15,
  description: 15,
  location: 10,
  education: 5,
  salary_employment: 5,
};

export interface EligibilityCheckResult {
  eligible: boolean;
  rejectionReason: string | null;
}

export interface MatchComputationResult {
  match_score: number;
  skills_score: number;
  title_score: number;
  experience_score: number;
  description_score: number;
  education_score: number;
  location_score: number;
  salary_score: number;
  match_tier: MatchTier;
  eligible: boolean;
  rejection_reason: string | null;
  is_dream_company: boolean;
  matched_skills: string[];
  missing_skills: string[];
  match_explanation: string;
  explanation_details: MatchExplanationDetails;
}

const EXPERIENCE_RANK: Record<string, number> = {
  internship: 0,
  fresher: 1,
  "entry level": 1,
  entry: 1,
  junior: 2,
  "mid-level": 3,
  mid: 3,
  senior: 4,
  lead: 5,
  manager: 5,
  staff: 6,
  principal: 6,
  executive: 6,
};

const STOP_TITLE_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "senior",
  "junior",
  "jr",
  "sr",
  "lead",
  "staff",
  "principal",
  "intern",
  "remote",
  "hybrid",
  "full",
  "time",
  "part",
  "contract",
  "ii",
  "iii",
  "iv",
  "level",
  "team",
]);

function inferJobExperienceRank(job: {
  title: string;
  experience?: string | null;
  description: string;
}): number | null {
  const hay = `${job.title} ${job.experience || ""}`.toLowerCase();
  if (/\bintern(ship)?\b/.test(hay)) return 0;
  if (/\b(fresher|entry[- ]level|new grad|graduate)\b/.test(hay)) return 1;
  if (/\b(junior|jr\.?)\b/.test(hay)) return 2;
  if (/\b(principal|staff|director|vp|head of)\b/.test(hay)) return 6;
  if (/\b(lead|manager|architect)\b/.test(hay)) return 5;
  if (/\b(senior|sr\.?)\b/.test(hay)) return 4;

  const signals = extractJobSignals({
    title: job.title,
    description: job.description,
    experience: job.experience,
  });
  if (signals.minYearsRequired !== null) {
    if (signals.minYearsRequired <= 1) return 1;
    if (signals.minYearsRequired <= 2) return 2;
    if (signals.minYearsRequired <= 4) return 3;
    if (signals.minYearsRequired <= 7) return 4;
    return 5;
  }
  return null;
}

function resolveUserExperienceRank(
  resume: StructuredResume | null,
  preferences: Partial<JobPreferences>
): number {
  const prefKey = (preferences.experience_level || "").toLowerCase().trim();
  if (prefKey && EXPERIENCE_RANK[prefKey] !== undefined) {
    return EXPERIENCE_RANK[prefKey];
  }
  const years = resume?.years_of_experience;
  if (typeof years === "number") {
    if (years <= 1) return 1;
    if (years <= 2) return 2;
    if (years <= 5) return 3;
    return 4;
  }
  return 2;
}

function tokenizeMeaningful(phrases: string[]): string[] {
  const tokens = new Set<string>();
  for (const p of phrases) {
    for (const raw of p.toLowerCase().split(/[^a-z0-9+#.]+/)) {
      const w = raw.trim();
      if (w.length >= 2 && !STOP_TITLE_WORDS.has(w)) {
        tokens.add(w);
      }
    }
  }
  return Array.from(tokens);
}

function computeLocationCompatibility(
  job: Pick<JobRecord, "location" | "is_remote" | "country">,
  preferences: Partial<JobPreferences>
): { compatible: boolean; score: number; hardMismatchReason: string | null } {
  const prefRemote = preferences.remote_preference || "any";
  const prefLocations = preferences.preferred_locations || [];
  const jobLocLower = (job.location || "").toLowerCase();
  const jobIsUnspecifiedLoc =
    !job.location ||
    jobLocLower === "unspecified" ||
    jobLocLower === "see listing" ||
    jobLocLower === "flexible" ||
    jobLocLower === "anywhere";
  const jobSupportsRemote =
    Boolean(job.is_remote) ||
    jobLocLower.includes("remote") ||
    jobLocLower.includes("anywhere") ||
    jobLocLower.includes("worldwide");

  const matchedLocation =
    prefLocations.length > 0 &&
    prefLocations.some(
      (l) =>
        (l.city && jobLocLower.includes(l.city.toLowerCase())) ||
        (l.state && jobLocLower.includes(l.state.toLowerCase())) ||
        (l.country &&
          (jobLocLower.includes(l.country.toLowerCase()) ||
            (job.country || "").toLowerCase() === l.country.toLowerCase()))
    );

  // Check explicit geographic lock like "US Only", "United States Only", "Europe Only"
  if (
    jobSupportsRemote &&
    prefLocations.length > 0 &&
    !matchedLocation &&
    !/worldwide|anywhere|global/i.test(jobLocLower)
  ) {
    const restrictedRegionMatch = jobLocLower.match(
      /\b(usa?|united states|canada|uk|united kingdom|eu|europe|germany|australia)\b/i
    );
    if (restrictedRegionMatch) {
      const restrictedRegion = restrictedRegionMatch[1].toLowerCase();
      const userCountries = prefLocations.map((l) => (l.country || "").toLowerCase());
      const matchesRestricted = userCountries.some((c) => {
        if (!c) return false;
        if ((restrictedRegion === "us" || restrictedRegion === "usa" || restrictedRegion === "united states") && (c === "usa" || c === "us" || c.includes("united states"))) {
          return true;
        }
        if ((restrictedRegion === "uk" || restrictedRegion === "united kingdom") && (c === "uk" || c.includes("united kingdom"))) {
          return true;
        }
        return c.includes(restrictedRegion) || restrictedRegion.includes(c);
      });
      if (userCountries.some(Boolean) && !matchesRestricted && prefRemote !== "international") {
        return {
          compatible: false,
          score: 20,
          hardMismatchReason: `Role location restriction (${job.location}) does not match preferred locations`,
        };
      }
    }
  }

  if (prefRemote === "remote") {
    if (jobSupportsRemote) return { compatible: true, score: 100, hardMismatchReason: null };
    if (jobIsUnspecifiedLoc) return { compatible: true, score: 65, hardMismatchReason: null };
    return {
      compatible: false,
      score: 10,
      hardMismatchReason: `On-site location (${job.location}) conflicts with Remote-only preference`,
    };
  }

  if (prefRemote === "onsite" && prefLocations.length > 0) {
    if (matchedLocation) return { compatible: true, score: 100, hardMismatchReason: null };
    if (jobIsUnspecifiedLoc) return { compatible: true, score: 65, hardMismatchReason: null };
    return {
      compatible: false,
      score: 15,
      hardMismatchReason: `Location (${job.location}) is outside preferred on-site cities`,
    };
  }

  if (matchedLocation) return { compatible: true, score: 100, hardMismatchReason: null };
  if (jobSupportsRemote) return { compatible: true, score: prefLocations.length > 0 ? 85 : 95, hardMismatchReason: null };
  if (jobIsUnspecifiedLoc) return { compatible: true, score: 70, hardMismatchReason: null };
  return { compatible: true, score: prefLocations.length === 0 ? 75 : 40, hardMismatchReason: null };
}

export function normalizeWeights(weights?: Partial<MatchingWeights>): MatchingWeights {
  const merged: MatchingWeights = {
    skills: Number(weights?.skills ?? DEFAULT_MATCHING_WEIGHTS.skills),
    title: Number(weights?.title ?? DEFAULT_MATCHING_WEIGHTS.title),
    experience: Number(weights?.experience ?? DEFAULT_MATCHING_WEIGHTS.experience),
    description: Number(weights?.description ?? DEFAULT_MATCHING_WEIGHTS.description),
    location: Number(weights?.location ?? DEFAULT_MATCHING_WEIGHTS.location),
    education: Number(weights?.education ?? DEFAULT_MATCHING_WEIGHTS.education),
    salary_employment: Number(
      weights?.salary_employment ?? DEFAULT_MATCHING_WEIGHTS.salary_employment
    ),
  };

  const sum =
    merged.skills +
    merged.title +
    merged.experience +
    merged.description +
    merged.location +
    merged.education +
    merged.salary_employment;

  if (sum <= 0) return { ...DEFAULT_MATCHING_WEIGHTS };

  const scale = 100 / sum;
  return {
    skills: merged.skills * scale,
    title: merged.title * scale,
    experience: merged.experience * scale,
    description: merged.description * scale,
    location: merged.location * scale,
    education: merged.education * scale,
    salary_employment: merged.salary_employment * scale,
  };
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
  > & { country?: string | null; posted_at?: string | null; expires_at?: string | null; status?: string | null };
  resume: StructuredResume | null;
  preferences: Partial<JobPreferences>;
  weights?: Partial<MatchingWeights>;
}): MatchComputationResult {
  const { job, resume, preferences } = params;
  const activeWeights = normalizeWeights(params.weights);
  const signals = extractJobSignals({
    title: job.title,
    description: job.description,
    requirements: job.requirements,
    experience: job.experience,
    posted_at: job.posted_at,
    expires_at: job.expires_at,
    status: job.status,
  });

  const jobReqs = signals.requirements;
  const jobTitleLower = (job.title || "").toLowerCase();
  const jobDescLower = (job.description || "").toLowerCase();
  const jobTextLower = `${jobTitleLower} ${jobDescLower} ${jobReqs.join(" ").toLowerCase()}`;
  const companyLower = (job.company || "").toLowerCase();

  // --------------------------------------------------------------------------
  // 1. Skills Compatibility (30%)
  // --------------------------------------------------------------------------
  const candidateSkills = Array.from(
    new Set([
      ...(resume?.skills || []),
      ...(preferences.skills || []),
      ...(resume?.projects || []).flatMap((p) => p.technologies || []),
    ])
  )
    .map((s) => s.trim())
    .filter((s) => s.length >= 1);

  const matchedSkills: string[] = [];
  for (const sk of candidateSkills) {
    if (containsTermBoundary(jobTextLower, sk)) {
      if (!matchedSkills.some((m) => m.toLowerCase() === sk.toLowerCase())) {
        matchedSkills.push(sk);
      }
    }
  }

  const missingSkills: string[] = [];
  for (const req of jobReqs) {
    const clean = req.trim();
    if (
      clean &&
      !candidateSkills.some((c) => c.toLowerCase() === clean.toLowerCase()) &&
      !missingSkills.some((m) => m.toLowerCase() === clean.toLowerCase())
    ) {
      missingSkills.push(clean);
    }
  }

  let skillsScore = 0;
  if (candidateSkills.length > 0) {
    const denominator =
      jobReqs.length > 0
        ? Math.min(Math.max(jobReqs.length, 3), 8)
        : Math.min(Math.max(candidateSkills.length, 4), 8);
    const coverageRatio = Math.min(1, matchedSkills.length / denominator);
    skillsScore = matchedSkills.length === 0 ? 5 : Math.min(100, Math.round(25 + coverageRatio * 75));
  } else {
    skillsScore = 20;
  }

  // --------------------------------------------------------------------------
  // 2. Job Title & Role Relevance (20%)
  // --------------------------------------------------------------------------
  const targetTitles = Array.from(
    new Set([
      ...(preferences.job_titles || []),
      ...(resume?.experience || []).map((e) => e.role).filter(Boolean),
    ])
  ).filter(Boolean);

  const exactPhraseMatch = targetTitles.some((t) =>
    jobTitleLower.includes(t.trim().toLowerCase())
  );
  const titleTokens = tokenizeMeaningful(targetTitles);
  const matchedTitleTokens = titleTokens.filter((tok) => containsTermBoundary(jobTitleLower, tok));

  let titleScore = 0;
  if (exactPhraseMatch) {
    titleScore = 98;
  } else if (titleTokens.length > 0 && matchedTitleTokens.length > 0) {
    const tokRatio = matchedTitleTokens.length / Math.min(titleTokens.length, 3);
    titleScore = Math.min(90, Math.round(40 + tokRatio * 50));
  } else if (titleTokens.length === 0) {
    titleScore = matchedSkills.length >= 2 ? 60 : 20;
  }

  const matchedTitle = exactPhraseMatch || matchedTitleTokens.length > 0;

  // --------------------------------------------------------------------------
  // 3. Experience Compatibility (15%)
  // --------------------------------------------------------------------------
  const userExpRank = resolveUserExperienceRank(resume, preferences);
  const jobExpRank = inferJobExperienceRank(job);
  let experienceScore = 70; // neutral when job omits seniority/years
  let experienceHardGap: string | null = null;
  let experienceCompatible = true;

  if (jobExpRank !== null) {
    const gapOverUser = jobExpRank - userExpRank;
    if (userExpRank <= 1 && jobExpRank >= 4) {
      experienceCompatible = false;
      experienceHardGap = `Job seniority (${signals.experience || "Senior"}) significantly exceeds your ${preferences.experience_level || "entry"} experience level`;
      experienceScore = 15;
    } else if (userExpRank <= 2 && jobExpRank >= 6) {
      experienceCompatible = false;
      experienceHardGap = `Role requires Principal/Staff/Director level beyond your current experience`;
      experienceScore = 15;
    } else if (gapOverUser > 0) {
      experienceScore = Math.max(25, 92 - gapOverUser * 24);
      experienceCompatible = gapOverUser <= 1;
    } else {
      const diff = Math.abs(gapOverUser);
      experienceScore = diff === 0 ? 100 : Math.max(60, 95 - diff * 12);
    }
  }

  // --------------------------------------------------------------------------
  // 4. Job Description & Background Relevance (15%)
  // --------------------------------------------------------------------------
  const backgroundPhrases = [
    ...(preferences.job_categories || []),
    resume?.summary || "",
    ...(resume?.projects || []).map((p) => `${p.name} ${p.description} ${(p.technologies || []).join(" ")}`),
    ...(resume?.experience || []).flatMap((e) => [e.role, ...(e.highlights || [])]),
    ...(resume?.certifications || []),
  ].filter(Boolean);

  const backgroundTokens = Array.from(
    new Set([
      ...tokenizeMeaningful(backgroundPhrases).filter((w) => w.length >= 4),
      ...candidateSkills.map((s) => s.toLowerCase()),
    ])
  );
  const uniqueBackgroundHits = backgroundTokens.filter((tok) =>
    containsTermBoundary(jobDescLower || jobTextLower, tok)
  );
  const descriptionScore =
    backgroundTokens.length === 0
      ? Math.min(75, skillsScore)
      : uniqueBackgroundHits.length === 0
        ? 5
        : Math.min(
            100,
            Math.round(
              35 + (uniqueBackgroundHits.length / Math.min(backgroundTokens.length, 6)) * 65
            )
          );

  // --------------------------------------------------------------------------
  // 5. Location & Work Preference (10%)
  // --------------------------------------------------------------------------
  const locResult = computeLocationCompatibility(
    { location: job.location, is_remote: job.is_remote, country: job.country ?? null },
    preferences
  );

  // --------------------------------------------------------------------------
  // 6. Education & Qualifications (5%)
  // --------------------------------------------------------------------------
  const userEduText = (resume?.education || [])
    .map((e) => `${e.degree} ${e.field || ""}`)
    .join(" ")
    .toLowerCase();
  const hasAnyDegree = (resume?.education?.length || 0) > 0;
  const hasMastersOrPhd = /master|m\.?s\b|m\.?tech|mba|ph\.?d|doctorate/i.test(userEduText);
  const hasPhd = /ph\.?d|doctorate/i.test(userEduText);

  let educationScore = hasAnyDegree ? 85 : 70;
  let educationMismatchReason: string | null = null;
  const missingQualifications: string[] = [];

  if (signals.educationRequired === "phd" && !hasPhd) {
    educationScore = 25;
    missingQualifications.push("Doctorate / PhD listed in qualifications");
    if (signals.educationMandatory) {
      educationMismatchReason = "Job strictly requires a PhD / Doctorate";
    }
  } else if (signals.educationRequired === "masters" && !hasMastersOrPhd) {
    educationScore = 50;
    missingQualifications.push("Master's degree mentioned as preferred/required");
    if (signals.educationMandatory && !hasAnyDegree) {
      educationMismatchReason = "Job requires a Master's degree";
    }
  } else if (signals.educationRequired === "bachelors" && !hasAnyDegree) {
    educationScore = 45;
    missingQualifications.push("Bachelor's degree mentioned in listing");
  } else if (hasAnyDegree) {
    educationScore = 95;
  }

  // --------------------------------------------------------------------------
  // 7. Employment Type & Salary Preference (5%)
  // --------------------------------------------------------------------------
  let salaryScore = 85; // neutral baseline when undisclosed (never reject undisclosed salary)
  if (preferences.employment_types && preferences.employment_types.length > 0 && job.job_type) {
    const jtLower = job.job_type.toLowerCase();
    const empMatch = preferences.employment_types.some(
      (et) => jtLower.includes(et.toLowerCase()) || et.toLowerCase().includes(jtLower)
    );
    if (!empMatch) salaryScore -= 25;
  }
  if (preferences.minimum_salary && job.salary_max && job.salary_max < preferences.minimum_salary) {
    salaryScore = preferences.salary_negotiable ? Math.min(salaryScore, 60) : Math.min(salaryScore, 35);
  } else if (
    preferences.minimum_salary &&
    job.salary_min &&
    job.salary_min >= preferences.minimum_salary
  ) {
    salaryScore = 100;
  }
  salaryScore = Math.max(0, Math.min(100, salaryScore));

  // --------------------------------------------------------------------------
  // Stage 3 — Eligibility Filtering
  // --------------------------------------------------------------------------
  const isExcludedCompany = (preferences.excluded_companies || []).some(
    (ex) => ex.trim() && companyLower.includes(ex.trim().toLowerCase())
  );
  const isExcludedCategory = (preferences.excluded_categories || []).some(
    (cat) => cat.trim() && containsTermBoundary(jobTextLower, cat.trim())
  );

  let eligible = true;
  let rejectionReason: string | null = null;

  if (signals.isExpired) {
    eligible = false;
    rejectionReason = "Job listing appears expired or closed";
  } else if (isExcludedCompany) {
    eligible = false;
    rejectionReason = `Company (${job.company}) is in your excluded companies list`;
  } else if (isExcludedCategory) {
    eligible = false;
    rejectionReason = "Role matches an excluded career category";
  } else if (!locResult.compatible && locResult.hardMismatchReason) {
    eligible = false;
    rejectionReason = locResult.hardMismatchReason;
  } else if (experienceHardGap) {
    eligible = false;
    rejectionReason = experienceHardGap;
  } else if (educationMismatchReason) {
    eligible = false;
    rejectionReason = educationMismatchReason;
  } else if (
    matchedSkills.length === 0 &&
    !matchedTitle &&
    uniqueBackgroundHits.length < 2 &&
    (candidateSkills.length > 0 || titleTokens.length > 0)
  ) {
    eligible = false;
    rejectionReason = "Zero target skill or role title overlap with your resume and preferences";
  }

  // --------------------------------------------------------------------------
  // Stage 4 & 5 — Weighted Composite Scoring & Tiers
  // --------------------------------------------------------------------------
  const baseComposite =
    (skillsScore * activeWeights.skills +
      titleScore * activeWeights.title +
      experienceScore * activeWeights.experience +
      descriptionScore * activeWeights.description +
      locResult.score * activeWeights.location +
      educationScore * activeWeights.education +
      salaryScore * activeWeights.salary_employment) /
    100;

  const isDreamCompany = (preferences.dream_companies || []).some(
    (d) => d.trim() && companyLower.includes(d.trim().toLowerCase())
  );
  const isPriorityCompany = (preferences.priority_companies || []).some(
    (d) => d.trim() && companyLower.includes(d.trim().toLowerCase())
  );

  let weighted = baseComposite;
  // Dream Company priority boost applies ONLY to eligible jobs passing baseline relevance (>= 50)
  if (eligible && baseComposite >= 50) {
    if (isDreamCompany) weighted += 4;
    if (isPriorityCompany) weighted += 2;
  }
  if (!eligible) {
    weighted = Math.min(weighted, isExcludedCompany ? 15 : 45);
  }

  const finalScore = Math.max(0, Math.min(100, Math.round(weighted)));

  let matchTier: MatchTier = "low";
  if (!eligible) matchTier = "ineligible";
  else if (finalScore >= 80) matchTier = "excellent";
  else if (finalScore >= 65) matchTier = "good";
  else if (finalScore >= 50) matchTier = "possible";

  // --------------------------------------------------------------------------
  // Stage C — "Why This Job Matches You" Grounded Explanation
  // --------------------------------------------------------------------------
  const reasons: string[] = [];
  if (matchedSkills.length > 0) {
    reasons.push(
      `${matchedSkills.slice(0, 5).join(", ")} ${matchedSkills.length === 1 ? "matches" : "match"} your resume`
    );
  }
  if (matchedTitle) {
    reasons.push(`Role title (${job.title}) aligns with your target roles`);
  }
  if ((resume?.projects?.length || 0) > 0 && uniqueBackgroundHits.length >= 2) {
    reasons.push("Your project and work background aligns with the job description");
  }
  if (experienceCompatible) {
    reasons.push(
      signals.experience
        ? `Experience requirement (${signals.experience}) is compatible`
        : "Experience requirements are compatible"
    );
  }
  if (locResult.compatible && locResult.score >= 85) {
    reasons.push(`Work location matches your preference (${job.location})`);
  }
  if (isDreamCompany) {
    reasons.push(`Dream Company priority match (${job.company})`);
  }
  if (rejectionReason) {
    reasons.unshift(`Filtered: ${rejectionReason}`);
  }
  if (reasons.length === 0) {
    reasons.push(`Partial overlap with your profile (${finalScore}/100)`);
  }

  for (const gap of missingSkills.slice(0, 4)) {
    missingQualifications.push(`Listing mentions ${gap}, which is not clearly present in your resume`);
  }

  return {
    match_score: finalScore,
    skills_score: skillsScore,
    title_score: titleScore,
    experience_score: experienceScore,
    description_score: descriptionScore,
    education_score: educationScore,
    location_score: locResult.score,
    salary_score: salaryScore,
    match_tier: matchTier,
    eligible,
    rejection_reason: rejectionReason,
    is_dream_company: isDreamCompany,
    matched_skills: matchedSkills.slice(0, 12),
    missing_skills: missingSkills.slice(0, 8),
    match_explanation: reasons.join(". ") + ".",
    explanation_details: {
      reasons,
      missing_qualifications: missingQualifications,
      skill_gaps: missingSkills.slice(0, 8),
      matched_title: matchedTitle,
      location_compatible: locResult.compatible,
      experience_compatible: experienceCompatible,
    },
  };
}
