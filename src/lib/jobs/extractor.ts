import type { DiscoveredJobInput } from "./adapters/types";

const KNOWN_SKILL_TERMS = [
  "Python",
  "TypeScript",
  "JavaScript",
  "React",
  "Next.js",
  "Node.js",
  "Java",
  "Go",
  "Golang",
  "Rust",
  "C++",
  "C#",
  ".NET",
  "SQL",
  "PostgreSQL",
  "MySQL",
  "MongoDB",
  "Redis",
  "GraphQL",
  "REST API",
  "FastAPI",
  "Django",
  "Flask",
  "Spring Boot",
  "Docker",
  "Kubernetes",
  "AWS",
  "Azure",
  "GCP",
  "Terraform",
  "CI/CD",
  "Git",
  "Linux",
  "Tailwind CSS",
  "HTML",
  "CSS",
  "Machine Learning",
  "Deep Learning",
  "PyTorch",
  "TensorFlow",
  "LLM",
  "NLP",
  "Data Engineering",
  "Spark",
  "Kafka",
  "Airflow",
  "dbt",
  "Snowflake",
  "Power BI",
  "Tableau",
  "Figma",
  "UI/UX",
  "Product Management",
  "Agile",
  "Scrum",
  "QA",
  "Playwright",
  "Cypress",
  "Selenium",
  "Android",
  "Kotlin",
  "Swift",
  "iOS",
  "Flutter",
  "React Native",
  "DevOps",
  "SRE",
  "Cybersecurity",
];

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function containsTermBoundary(haystackLower: string, term: string): boolean {
  const clean = term.trim().toLowerCase();
  if (!clean) return false;
  if (clean.length <= 4 || /[^a-z0-9\s]/.test(clean)) {
    const pattern = new RegExp(`(^|[^a-z0-9_+#.])${escapeRegex(clean)}([^a-z0-9_+#.]|$)`, "i");
    return pattern.test(haystackLower);
  }
  const pattern = new RegExp(`\\b${escapeRegex(clean)}\\b`, "i");
  return pattern.test(haystackLower) || haystackLower.includes(clean);
}

/**
 * Normalizes Company + Title + Primary Location into a deterministic cross-source
 * fingerprint to eliminate duplicate job listings posted across multiple feeds.
 */
export function computeJobFingerprint(title: string, company: string, location: string): string {
  const normCompany = company
    .toLowerCase()
    .replace(/\b(inc|llc|ltd|corp|corporation|pvt|limited|gmbh|co)\b\.?/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

  const normTitle = title
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9+#]+/g, " ")
    .trim();

  const locLower = (location || "remote").toLowerCase();
  const normLoc = locLower.includes("remote")
    ? "remote"
    : locLower
        .split(",")[0]
        .replace(/[^a-z0-9]+/g, " ")
        .trim() || "unspecified";

  return `${normCompany}::${normTitle}::${normLoc}`;
}

export interface ExtractedJobSignals {
  requirements: string[];
  experience: string | null;
  minYearsRequired: number | null;
  educationRequired: "phd" | "masters" | "bachelors" | null;
  educationMandatory: boolean;
  isExpired: boolean;
  expiresAt: string | null;
}

export function extractJobSignals(job: {
  title: string;
  description: string;
  requirements?: string[];
  experience?: string | null;
  posted_at?: string | null;
  expires_at?: string | null;
  status?: string | null;
}): ExtractedJobSignals {
  const combined = `${job.title} ${job.description}`.toLowerCase();

  const reqSet = new Map<string, string>();
  for (const r of job.requirements || []) {
    const t = r.trim();
    if (t.length > 1) reqSet.set(t.toLowerCase(), t);
  }
  for (const term of KNOWN_SKILL_TERMS) {
    if (!reqSet.has(term.toLowerCase()) && containsTermBoundary(combined, term)) {
      reqSet.set(term.toLowerCase(), term);
    }
  }

  // Parse explicit years of experience
  let minYearsRequired: number | null = null;
  const yearMatches = Array.from(
    combined.matchAll(/(\d{1,2})\s*(?:\+|to|-|–)?\s*(?:\d{1,2})?\s*years?(?:\s+of)?\s+(?:experience|exp)/gi)
  );
  if (yearMatches.length > 0) {
    const nums = yearMatches
      .map((m) => Number(m[1]))
      .filter((n) => Number.isFinite(n) && n >= 0 && n <= 20);
    if (nums.length > 0) {
      minYearsRequired = Math.min(...nums);
    }
  }

  let experience = job.experience || null;
  if (!experience) {
    if (/\bintern(ship)?\b/i.test(job.title)) experience = "Internship";
    else if (/\bfresher\b|\bentry[- ]level\b|\bnew grad\b/i.test(combined)) experience = "Entry Level";
    else if (/\bjunior\b|\bjr\.?\b/i.test(job.title)) experience = "Junior";
    else if (/\bprincipal\b|\bstaff\b|\bdirector\b/i.test(job.title)) experience = "Lead / Staff";
    else if (/\bsenior\b|\bsr\.?\b/i.test(job.title)) experience = "Senior";
    else if (minYearsRequired !== null) experience = `${minYearsRequired}+ years`;
  }

  // Education requirement detection
  let educationRequired: "phd" | "masters" | "bachelors" | null = null;
  if (/\bph\.?d\b|\bdoctorate\b/i.test(combined)) educationRequired = "phd";
  else if (/\bmaster'?s\b|\bm\.?s\.?\b|\bm\.?tech\b|\bmba\b/i.test(combined)) educationRequired = "masters";
  else if (/\bbachelor'?s\b|\bb\.?s\.?\b|\bb\.?tech\b|\bb\.?e\.?\b|\bdegree\b/i.test(combined)) {
    educationRequired = "bachelors";
  }

  const educationMandatory = Boolean(
    educationRequired &&
      /(?:must have|required|mandatory|requires)\s+(?:a\s+)?(?:bachelor|master|ph\.?d|degree)/i.test(
        combined
      )
  );

  // Expiration / closed detection
  const now = Date.now();
  let isExpired = job.status === "expired" || job.status === "closed";
  if (
    /no longer accepting applications|position has been filled|job is closed|\[closed\]|\(closed\)/i.test(
      combined
    )
  ) {
    isExpired = true;
  }
  if (job.expires_at) {
    const expMs = new Date(job.expires_at).getTime();
    if (!Number.isNaN(expMs) && expMs < now) {
      isExpired = true;
    }
  } else if (job.posted_at) {
    const postMs = new Date(job.posted_at).getTime();
    // Jobs older than 75 days without refresh are treated as stale/expired
    if (!Number.isNaN(postMs) && now - postMs > 75 * 24 * 60 * 60 * 1000) {
      isExpired = true;
    }
  }

  return {
    requirements: Array.from(reqSet.values()).slice(0, 20),
    experience,
    minYearsRequired,
    educationRequired,
    educationMandatory,
    isExpired,
    expiresAt: job.expires_at || null,
  };
}

export function enrichDiscoveredJob(input: DiscoveredJobInput): DiscoveredJobInput & {
  fingerprint: string;
  isExpired: boolean;
} {
  const signals = extractJobSignals({
    title: input.title,
    description: input.description,
    requirements: input.requirements,
    experience: input.experience,
    posted_at: input.posted_at,
  });

  return {
    ...input,
    requirements: signals.requirements,
    experience: signals.experience,
    fingerprint: computeJobFingerprint(input.title, input.company, input.location),
    isExpired: signals.isExpired,
  };
}
