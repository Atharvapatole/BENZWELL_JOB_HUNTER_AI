"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import {
  Briefcase,
  Building2,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  DollarSign,
  ExternalLink,
  FileText,
  Globe,
  Plus,
  Rocket,
  Settings2,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { BrandLogo } from "@/components/ui/brand-logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Select, StatusNotice, Switch, Textarea } from "@/components/ui/primitives";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import type { PreferredLocation, RemotePreference, StructuredResume } from "@/types/database";

const STEPS = [
  { id: 1, title: "Upload Resume", icon: FileText },
  { id: 2, title: "Target Roles", icon: Sparkles },
  { id: 3, title: "Dream Companies", icon: Building2 },
  { id: 4, title: "Job Locations", icon: Globe },
  { id: 5, title: "Experience Level", icon: Briefcase },
  { id: 6, title: "Salary", icon: DollarSign },
  { id: 7, title: "Search Settings", icon: Settings2 },
  { id: 8, title: "Automation Consent", icon: ShieldCheck },
];

const JOB_CATEGORY_OPTIONS = [
  "Technology",
  "Software Engineering",
  "Artificial Intelligence",
  "Data & Analytics",
  "Finance",
  "Banking",
  "Accounting",
  "Marketing",
  "Sales",
  "Human Resources",
  "Design",
  "Product Management",
  "Operations",
];

const POPULAR_COMPANIES = [
  "Google",
  "Microsoft",
  "Amazon",
  "TCS",
  "Infosys",
  "Wipro",
  "Accenture",
  "Deloitte",
  "JPMorgan Chase",
  "Stripe",
  "Cloudflare",
  "Databricks",
];

const EXPERIENCE_LEVELS = [
  "Internship",
  "Fresher",
  "Entry Level",
  "Junior",
  "Mid-Level",
  "Senior",
  "Lead",
  "Manager",
  "Executive",
];

const EMPLOYMENT_TYPES = ["Full-time", "Part-time", "Contract", "Internship"];

export function OnboardingWizard() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState(1);
  const [loadingInit, setLoadingInit] = useState(true);
  const [saving, setSaving] = useState(false);

  // Resume state
  const [resumeId, setResumeId] = useState<string | null>(null);
  const [resumeFileName, setResumeFileName] = useState<string>("");
  const [signedResumeUrl, setSignedResumeUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [parseWarning, setParseWarning] = useState<string | null>(null);
  const [structuredResume, setStructuredResume] = useState<StructuredResume>({
    full_name: "",
    email: "",
    phone: "",
    location: "",
    summary: "",
    skills: [],
    experience: [],
    previous_companies: [],
    education: [],
    certifications: [],
    projects: [],
    achievements: [],
    years_of_experience: 0,
  });

  // Preferences state
  const [customPrompt, setCustomPrompt] = useState("");
  const [parsingPrompt, setParsingPrompt] = useState(false);
  const [jobCategories, setJobCategories] = useState<string[]>([]);
  const [jobTitles, setJobTitles] = useState<string[]>([]);
  const [skills, setSkills] = useState<string[]>([]);
  const [newTitleInput, setNewTitleInput] = useState("");
  const [newSkillInput, setNewSkillInput] = useState("");

  const [dreamCompanies, setDreamCompanies] = useState<string[]>([]);
  const [priorityCompanies, setPriorityCompanies] = useState<string[]>([]);
  const [companyInput, setCompanyInput] = useState("");
  const [searchOnlyDream, setSearchOnlyDream] = useState(false);

  const [locations, setLocations] = useState<PreferredLocation[]>([
    { country: "India", state: "", city: "Bengaluru" },
  ]);
  const [locCountry, setLocCountry] = useState("");
  const [locState, setLocState] = useState("");
  const [locCity, setLocCity] = useState("");
  const [remotePreference, setRemotePreference] = useState<RemotePreference>("any");

  const [experienceLevel, setExperienceLevel] = useState("Mid-Level");
  const [minSalary, setMinSalary] = useState<string>("");
  const [maxSalary, setMaxSalary] = useState<string>("");
  const [currency, setCurrency] = useState("USD");
  const [salaryNegotiable, setSalaryNegotiable] = useState(true);

  const [employmentTypes, setEmploymentTypes] = useState<string[]>(["Full-time"]);
  const [noticePeriod, setNoticePeriod] = useState("Immediate");
  const [excludedCompanies, setExcludedCompanies] = useState<string[]>([]);
  const [excludedCompanyInput, setExcludedCompanyInput] = useState("");
  const [excludedCategories, setExcludedCategories] = useState<string[]>([]);
  const [dailyLimit, setDailyLimit] = useState<number>(10);
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [scheduleTime, setScheduleTime] = useState("07:00");

  const [autoSearch, setAutoSearch] = useState(true);
  const [autoPrepare, setAutoPrepare] = useState(true);
  const [autoApply, setAutoApply] = useState(false);
  const [consentChecked, setConsentChecked] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/onboarding");
        if (!res.ok) {
          try {
            const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
            if (tz) setTimezone(tz);
          } catch {
            // ignore
          }
          return;
        }
        const data = await res.json();
        if (data.resume) {
          setResumeId(data.resume.id);
          setResumeFileName(data.resume.file_name);
          setSignedResumeUrl(data.resume.signedUrl || null);
          if (data.resume.structured_resume) {
            setStructuredResume((prev) => ({ ...prev, ...data.resume.structured_resume }));
          }
        }
        if (data.preferences) {
          const p = data.preferences;
          if (p.custom_prompt) setCustomPrompt(p.custom_prompt);
          if (p.job_categories?.length) setJobCategories(p.job_categories);
          if (p.job_titles?.length) setJobTitles(p.job_titles);
          if (p.skills?.length) setSkills(p.skills);
          if (p.dream_companies?.length) setDreamCompanies(p.dream_companies);
          if (p.priority_companies?.length) setPriorityCompanies(p.priority_companies);
          setSearchOnlyDream(Boolean(p.search_only_dream_companies));
          if (p.preferred_locations?.length) setLocations(p.preferred_locations);
          if (p.remote_preference) setRemotePreference(p.remote_preference);
          if (p.experience_level) setExperienceLevel(p.experience_level);
          if (p.minimum_salary != null) setMinSalary(String(p.minimum_salary));
          if (p.maximum_salary != null) setMaxSalary(String(p.maximum_salary));
          if (p.currency) setCurrency(p.currency);
          setSalaryNegotiable(p.salary_negotiable ?? true);
          if (p.employment_types?.length) setEmploymentTypes(p.employment_types);
          if (p.notice_period) setNoticePeriod(p.notice_period);
          if (p.excluded_companies?.length) setExcludedCompanies(p.excluded_companies);
          if (p.excluded_categories?.length) setExcludedCategories(p.excluded_categories);
          if (p.daily_application_limit) setDailyLimit(p.daily_application_limit);
          if (p.preferred_timezone) setTimezone(p.preferred_timezone);
          if (p.search_schedule_time) setScheduleTime(p.search_schedule_time);
          setAutoSearch(p.auto_search_enabled ?? true);
          setAutoPrepare(p.auto_prepare_enabled ?? true);
          setAutoApply(p.auto_apply_enabled ?? false);
        }
      } finally {
        setLoadingInit(false);
      }
    })();
  }, []);

  async function handleFileUpload(file: File) {
    const extOk = /\.(pdf|docx)$/i.test(file.name);
    if (!extOk) {
      toast.error("Only PDF and DOCX files are supported.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      toast.error("Maximum resume size is 10 MB.");
      return;
    }

    setUploading(true);
    setUploadProgress(25);
    setParseWarning(null);

    try {
      const formData = new FormData();
      formData.append("file", file);

      const timer = setInterval(() => {
        setUploadProgress((p) => (p < 85 ? p + 12 : p));
      }, 350);

      const res = await fetch("/api/resumes/upload", {
        method: "POST",
        body: formData,
      });

      clearInterval(timer);
      setUploadProgress(100);

      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Upload failed");
        return;
      }

      setResumeId(data.resume.id);
      setResumeFileName(data.resume.file_name);
      setSignedResumeUrl(data.signedUrl || null);
      setStructuredResume(data.resume.structured_resume);
      if (data.resume.structured_resume?.skills?.length) {
        setSkills((prev) =>
          Array.from(new Set([...prev, ...data.resume.structured_resume.skills]))
        );
      }
      if (data.warning) setParseWarning(data.warning);
      toast.success(
        data.usedAi
          ? `Resume extracted with ${data.provider}! Please verify details.`
          : "Resume uploaded and basic details extracted."
      );
    } catch {
      toast.error("Failed to upload resume.");
    } finally {
      setUploading(false);
    }
  }

  async function handleSaveResumeEdits() {
    if (!resumeId) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/resumes/${resumeId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ structured_resume: structuredResume }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to save edits");
        return;
      }
      toast.success("Verified resume profile saved.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteResume() {
    if (!resumeId) return;
    const res = await fetch(`/api/resumes/${resumeId}`, { method: "DELETE" });
    if (res.ok) {
      setResumeId(null);
      setResumeFileName("");
      setSignedResumeUrl(null);
      toast.success("Resume deleted.");
    }
  }

  async function handleParsePrompt() {
    if (customPrompt.trim().length < 4) {
      toast.error("Tell us briefly what kind of job you want first.");
      return;
    }
    setParsingPrompt(true);
    try {
      const res = await fetch("/api/ai/parse-preferences", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: customPrompt }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Could not analyze description");
        return;
      }
      setJobCategories((prev) => Array.from(new Set([...prev, ...(data.job_categories || [])])));
      setJobTitles((prev) => Array.from(new Set([...prev, ...(data.job_titles || [])])));
      setSkills((prev) => Array.from(new Set([...prev, ...(data.skills || [])])));
      toast.success("Generated structured job keywords from your description!");
    } finally {
      setParsingPrompt(false);
    }
  }

  async function handleActivateAgent() {
    if (!consentChecked) {
      toast.error("Please confirm your automation consent before activating.");
      return;
    }
    setSaving(true);
    try {
      if (resumeId) {
        await fetch(`/api/resumes/${resumeId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ structured_resume: structuredResume }),
        });
      }

      const res = await fetch("/api/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          job_categories: jobCategories,
          job_titles: jobTitles,
          skills,
          dream_companies: dreamCompanies,
          priority_companies: priorityCompanies,
          search_only_dream_companies: searchOnlyDream,
          excluded_companies: excludedCompanies,
          excluded_categories: excludedCategories,
          preferred_locations: locations,
          remote_preference: remotePreference,
          experience_level: experienceLevel,
          minimum_salary: minSalary ? Number(minSalary) : null,
          maximum_salary: maxSalary ? Number(maxSalary) : null,
          currency,
          salary_negotiable: salaryNegotiable,
          employment_types: employmentTypes,
          notice_period: noticePeriod,
          custom_prompt: customPrompt,
          daily_application_limit: dailyLimit,
          auto_search_enabled: autoSearch,
          auto_prepare_enabled: autoPrepare,
          auto_apply_enabled: autoApply,
          agent_active: true,
          preferred_timezone: timezone,
          search_schedule_time: scheduleTime,
          complete_onboarding: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to activate AI Job Hunter.");
        return;
      }
      toast.success("Your AI Job Hunter is active!");
      router.push("/dashboard");
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  const toggleItem = (list: string[], setList: (v: string[]) => void, item: string) => {
    setList(list.includes(item) ? list.filter((i) => i !== item) : [...list, item]);
  };

  if (loadingInit) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-emerald-500 border-t-transparent" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#060B18] pb-16">
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-[#0B1324]/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4">
          <BrandLogo showSubtitle />
          <div className="flex items-center gap-3">
            <span className="text-xs font-medium text-slate-500">
              Step {step} of {STEPS.length}
            </span>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 pt-8">
        {/* Progress Stepper */}
        <div className="mb-8 grid grid-cols-4 sm:grid-cols-8 gap-2">
          {STEPS.map((s) => {
            const Icon = s.icon;
            const active = s.id === step;
            const completed = s.id < step;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setStep(s.id)}
                className={`flex flex-col items-center gap-1.5 rounded-xl border p-2.5 text-center transition cursor-pointer ${
                  active
                    ? "border-emerald-500 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"
                    : completed
                    ? "border-emerald-500/30 bg-white dark:bg-[#0B1324] text-slate-700 dark:text-slate-200"
                    : "border-slate-200 dark:border-slate-800 bg-white/60 dark:bg-[#0B1324]/50 text-slate-400"
                }`}
              >
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800/80">
                  {completed ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Icon className="h-3.5 w-3.5" />}
                </div>
                <span className="text-[11px] font-medium leading-tight line-clamp-1">{s.title}</span>
              </button>
            );
          })}
        </div>

        <AnimatePresence mode="wait">
          <motion.div
            key={step}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.2 }}
          >
            <Card className="shadow-xl">
              <CardHeader>
                <CardTitle className="text-xl">{STEPS[step - 1].title}</CardTitle>
                <CardDescription>
                  {step === 1 && "Upload your PDF or DOCX resume. Review and verify extracted details—BENZWELL AI never invents experience."}
                  {step === 2 && "Describe what kind of job you want in plain English, or pick categories, titles, and skills."}
                  {step === 3 && "Add companies you dream of working for and mark your top priorities."}
                  {step === 4 && "Choose target countries, cities, and work mode preferences."}
                  {step === 5 && "Select your current career & experience level."}
                  {step === 6 && "Set expected compensation. Jobs without disclosed salaries are still evaluated."}
                  {step === 7 && "Fine-tune employment types, excluded companies, daily limits, and search schedule."}
                  {step === 8 && "Review and explicitly authorize how your AI Job Hunter works for you."}
                </CardDescription>
              </CardHeader>

              <CardContent className="space-y-6">
                {/* STEP 1: RESUME */}
                {step === 1 && (
                  <div className="space-y-6">
                    <div
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        const f = e.dataTransfer.files?.[0];
                        if (f) handleFileUpload(f);
                      }}
                      className="rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-500/70 bg-slate-50/70 dark:bg-[#070D1B] p-8 text-center transition"
                    >
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleFileUpload(f);
                        }}
                      />
                      <Upload className="mx-auto h-10 w-10 text-emerald-500 mb-3" />
                      <p className="text-sm font-semibold">
                        Drag & drop your resume here, or{" "}
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="text-emerald-500 underline cursor-pointer"
                        >
                          browse files
                        </button>
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        PDF or DOCX up to 10 MB. Stored privately in encrypted Supabase Storage.
                      </p>
                      {uploading && (
                        <div className="mx-auto mt-4 max-w-xs space-y-1.5">
                          <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                            <div
                              className="h-full bg-emerald-500 transition-all duration-300"
                              style={{ width: `${uploadProgress}%` }}
                            />
                          </div>
                          <p className="text-xs text-emerald-500">Extracting structured profile...</p>
                        </div>
                      )}
                    </div>

                    {parseWarning && <StatusNotice type="warning" message={parseWarning} />}

                    {resumeId && (
                      <div className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5">
                          <div className="flex items-center gap-2.5">
                            <FileText className="h-5 w-5 text-emerald-500" />
                            <div>
                              <p className="text-sm font-semibold">{resumeFileName}</p>
                              <p className="text-xs text-slate-500 dark:text-slate-400">
                                Stored privately • Verify extracted details below
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            {signedResumeUrl && (
                              <a href={signedResumeUrl} target="_blank" rel="noreferrer">
                                <Button variant="outline" size="sm">
                                  Preview <ExternalLink className="h-3.5 w-3.5" />
                                </Button>
                              </a>
                            )}
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => fileInputRef.current?.click()}
                            >
                              Replace
                            </Button>
                            <Button variant="danger" size="sm" onClick={handleDeleteResume}>
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </div>

                        <div className="grid gap-4 sm:grid-cols-3">
                          <div className="space-y-1">
                            <label className="text-xs font-medium">Full Name</label>
                            <Input
                              value={structuredResume.full_name}
                              onChange={(e) =>
                                setStructuredResume({ ...structuredResume, full_name: e.target.value })
                              }
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="text-xs font-medium">Email</label>
                            <Input
                              value={structuredResume.email}
                              onChange={(e) =>
                                setStructuredResume({ ...structuredResume, email: e.target.value })
                              }
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="text-xs font-medium">Phone</label>
                            <Input
                              value={structuredResume.phone}
                              onChange={(e) =>
                                setStructuredResume({ ...structuredResume, phone: e.target.value })
                              }
                            />
                          </div>
                        </div>

                        <div className="space-y-1">
                          <label className="text-xs font-medium">Professional Summary</label>
                          <Textarea
                            value={structuredResume.summary}
                            onChange={(e) =>
                              setStructuredResume({ ...structuredResume, summary: e.target.value })
                            }
                          />
                        </div>

                        <div className="space-y-1.5">
                          <label className="text-xs font-medium">Extracted Skills (comma separated)</label>
                          <Input
                            value={structuredResume.skills.join(", ")}
                            onChange={(e) =>
                              setStructuredResume({
                                ...structuredResume,
                                skills: e.target.value
                                  .split(",")
                                  .map((s) => s.trim())
                                  .filter(Boolean),
                              })
                            }
                          />
                        </div>

                        <div className="grid gap-4 sm:grid-cols-2 text-xs">
                          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
                            <p className="font-semibold mb-2">
                              Experience ({structuredResume.experience.length} roles)
                            </p>
                            {structuredResume.experience.length === 0 ? (
                              <p className="text-slate-500">No structured work entries detected yet.</p>
                            ) : (
                              <ul className="space-y-1.5">
                                {structuredResume.experience.map((ex, i) => (
                                  <li key={i} className="text-slate-600 dark:text-slate-300">
                                    <strong>{ex.role}</strong> at {ex.company} ({ex.duration})
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
                            <p className="font-semibold mb-2">
                              Education ({structuredResume.education.length}) & Projects ({structuredResume.projects.length})
                            </p>
                            {structuredResume.education.map((ed, i) => (
                              <p key={i} className="text-slate-600 dark:text-slate-300">
                                {ed.degree} — {ed.institution} {ed.year ? `(${ed.year})` : ""}
                              </p>
                            ))}
                            {structuredResume.certifications.length > 0 && (
                              <p className="mt-2 text-emerald-500">
                                Certifications: {structuredResume.certifications.join(", ")}
                              </p>
                            )}
                          </div>
                        </div>

                        <Button variant="secondary" size="sm" onClick={handleSaveResumeEdits} loading={saving}>
                          Save Verified Resume Details
                        </Button>
                      </div>
                    )}
                  </div>
                )}

                {/* STEP 2: TARGET ROLES */}
                {step === 2 && (
                  <div className="space-y-6">
                    <div className="space-y-2">
                      <label className="text-sm font-semibold">
                        What type of job are you looking for?
                      </label>
                      <Textarea
                        placeholder='e.g. "I want jobs in technology, especially AI, software development, and frontend development with React and Next.js."'
                        value={customPrompt}
                        onChange={(e) => setCustomPrompt(e.target.value)}
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={handleParsePrompt}
                        loading={parsingPrompt}
                      >
                        <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
                        Convert Description to Searchable Keywords
                      </Button>
                    </div>

                    <div className="space-y-2">
                      <label className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Job Categories
                      </label>
                      <div className="flex flex-wrap gap-2">
                        {JOB_CATEGORY_OPTIONS.map((cat) => {
                          const selected = jobCategories.includes(cat);
                          return (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => toggleItem(jobCategories, setJobCategories, cat)}
                              className={`rounded-full px-3 py-1.5 text-xs font-medium border transition cursor-pointer ${
                                selected
                                  ? "border-emerald-500 bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
                                  : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                              }`}
                            >
                              {cat}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-2">
                        <label className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                          Target Job Titles
                        </label>
                        <div className="flex gap-2">
                          <Input
                            placeholder="Add title (e.g. Frontend Developer)"
                            value={newTitleInput}
                            onChange={(e) => setNewTitleInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && newTitleInput.trim()) {
                                e.preventDefault();
                                setJobTitles((p) => Array.from(new Set([...p, newTitleInput.trim()])));
                                setNewTitleInput("");
                              }
                            }}
                          />
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => {
                              if (!newTitleInput.trim()) return;
                              setJobTitles((p) => Array.from(new Set([...p, newTitleInput.trim()])));
                              setNewTitleInput("");
                            }}
                          >
                            <Plus className="h-4 w-4" />
                          </Button>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {jobTitles.map((t) => (
                            <Badge key={t} variant="emerald" className="gap-1.5">
                              {t}
                              <button
                                type="button"
                                onClick={() => setJobTitles(jobTitles.filter((x) => x !== t))}
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </Badge>
                          ))}
                        </div>
                      </div>

                      <div className="space-y-2">
                        <label className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                          Key Skills
                        </label>
                        <div className="flex gap-2">
                          <Input
                            placeholder="Add skill (e.g. TypeScript)"
                            value={newSkillInput}
                            onChange={(e) => setNewSkillInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && newSkillInput.trim()) {
                                e.preventDefault();
                                setSkills((p) => Array.from(new Set([...p, newSkillInput.trim()])));
                                setNewSkillInput("");
                              }
                            }}
                          />
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => {
                              if (!newSkillInput.trim()) return;
                              setSkills((p) => Array.from(new Set([...p, newSkillInput.trim()])));
                              setNewSkillInput("");
                            }}
                          >
                            <Plus className="h-4 w-4" />
                          </Button>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {skills.map((s) => (
                            <Badge key={s} variant="blue" className="gap-1.5">
                              {s}
                              <button
                                type="button"
                                onClick={() => setSkills(skills.filter((x) => x !== s))}
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </Badge>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* STEP 3: DREAM COMPANIES */}
                {step === 3 && (
                  <div className="space-y-6">
                    <div className="space-y-2">
                      <label className="text-sm font-semibold">
                        Do you have any dream companies where you want to work?
                      </label>
                      <div className="flex gap-2">
                        <Input
                          placeholder="Enter company name (e.g. Stripe, Microsoft, Infosys)"
                          value={companyInput}
                          onChange={(e) => setCompanyInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && companyInput.trim()) {
                              e.preventDefault();
                              setDreamCompanies((p) =>
                                Array.from(new Set([...p, companyInput.trim()]))
                              );
                              setCompanyInput("");
                            }
                          }}
                        />
                        <Button
                          type="button"
                          onClick={() => {
                            if (!companyInput.trim()) return;
                            setDreamCompanies((p) =>
                              Array.from(new Set([...p, companyInput.trim()]))
                            );
                            setCompanyInput("");
                          }}
                        >
                          Add Company
                        </Button>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Quick Add Popular Employers
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {POPULAR_COMPANIES.map((c) => {
                          const added = dreamCompanies.includes(c);
                          return (
                            <button
                              key={c}
                              type="button"
                              onClick={() => toggleItem(dreamCompanies, setDreamCompanies, c)}
                              className={`rounded-xl px-3 py-1.5 text-xs font-medium border transition cursor-pointer ${
                                added
                                  ? "border-emerald-500 bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
                                  : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                              }`}
                            >
                              {added ? "✓ " : "+ "}
                              {c}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {dreamCompanies.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                          Your Dream Companies (click star to mark top priority)
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {dreamCompanies.map((c) => {
                            const isPriority = priorityCompanies.includes(c);
                            return (
                              <div
                                key={c}
                                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#070D1B] px-3 py-1.5 text-xs"
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    toggleItem(priorityCompanies, setPriorityCompanies, c)
                                  }
                                  title="Toggle priority"
                                  className="cursor-pointer"
                                >
                                  <Star
                                    className={`h-3.5 w-3.5 ${
                                      isPriority ? "fill-amber-400 text-amber-400" : "text-slate-400"
                                    }`}
                                  />
                                </button>
                                <span className="font-medium">{c}</span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDreamCompanies(dreamCompanies.filter((x) => x !== c));
                                    setPriorityCompanies(priorityCompanies.filter((x) => x !== c));
                                  }}
                                  className="text-slate-400 hover:text-rose-500"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 text-xs text-slate-600 dark:text-slate-300">
                      <p className="font-semibold text-emerald-500 mb-1">
                        Priority Highlight Mode (All-Company Discovery Active)
                      </p>
                      <p>
                        BENZWELL AI searches across ALL relevant companies so you never miss fast-moving opportunities, while highlighting openings at your Dream Companies with a <strong>DREAM COMPANY</strong> badge.
                      </p>
                    </div>
                  </div>
                )}

                {/* STEP 4: LOCATIONS */}
                {step === 4 && (
                  <div className="space-y-6">
                    <div className="space-y-2">
                      <label className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Work Mode Preference
                      </label>
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                        {(["any", "remote", "hybrid", "onsite", "international"] as RemotePreference[]).map(
                          (mode) => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => setRemotePreference(mode)}
                              className={`rounded-xl border px-3 py-2.5 text-xs font-semibold capitalize cursor-pointer transition ${
                                remotePreference === mode
                                  ? "border-emerald-500 bg-emerald-500/15 text-emerald-500"
                                  : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                              }`}
                            >
                              {mode === "any" ? "Any Mode" : mode}
                            </button>
                          )
                        )}
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-4">
                      <Input
                        placeholder="Country (e.g. India, USA)"
                        value={locCountry}
                        onChange={(e) => setLocCountry(e.target.value)}
                      />
                      <Input
                        placeholder="State (optional)"
                        value={locState}
                        onChange={(e) => setLocState(e.target.value)}
                      />
                      <Input
                        placeholder="City (e.g. Bengaluru)"
                        value={locCity}
                        onChange={(e) => setLocCity(e.target.value)}
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => {
                          if (!locCountry.trim() && !locCity.trim()) return;
                          setLocations([
                            ...locations,
                            {
                              country: locCountry.trim() || "Remote",
                              state: locState.trim(),
                              city: locCity.trim(),
                            },
                          ]);
                          setLocCountry("");
                          setLocState("");
                          setLocCity("");
                        }}
                      >
                        <Plus className="h-4 w-4" /> Add Location
                      </Button>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {locations.map((loc, idx) => (
                        <Badge key={idx} variant="emerald" className="gap-2 py-1 px-3">
                          {[loc.city, loc.state, loc.country].filter(Boolean).join(", ")}
                          <button
                            type="button"
                            onClick={() => setLocations(locations.filter((_, i) => i !== idx))}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}

                {/* STEP 5: EXPERIENCE */}
                {step === 5 && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {EXPERIENCE_LEVELS.map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => setExperienceLevel(lvl)}
                        className={`rounded-xl border p-4 text-left text-sm font-semibold transition cursor-pointer ${
                          experienceLevel === lvl
                            ? "border-emerald-500 bg-emerald-500/15 text-emerald-500"
                            : "border-slate-200 dark:border-slate-800 hover:border-slate-400"
                        }`}
                      >
                        {lvl}
                      </button>
                    ))}
                  </div>
                )}

                {/* STEP 6: SALARY */}
                {step === 6 && (
                  <div className="space-y-5">
                    <div className="grid gap-4 sm:grid-cols-3">
                      <div className="space-y-1.5">
                        <label className="text-xs font-medium">Currency</label>
                        <Select value={currency} onChange={(e) => setCurrency(e.target.value)}>
                          <option value="USD">USD ($)</option>
                          <option value="INR">INR (₹)</option>
                          <option value="EUR">EUR (€)</option>
                          <option value="GBP">GBP (£)</option>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-xs font-medium">Minimum Expected Salary (Annual)</label>
                        <Input
                          type="number"
                          placeholder="e.g. 80000"
                          value={minSalary}
                          onChange={(e) => setMinSalary(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-xs font-medium">Maximum Expected Salary (Annual)</label>
                        <Input
                          type="number"
                          placeholder="e.g. 140000"
                          value={maxSalary}
                          onChange={(e) => setMaxSalary(e.target.value)}
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 p-4">
                      <div>
                        <p className="text-sm font-medium">Salary Negotiable</p>
                        <p className="text-xs text-slate-500">
                          Jobs that do not disclose salary ranges will not be rejected automatically.
                        </p>
                      </div>
                      <Switch checked={salaryNegotiable} onCheckedChange={setSalaryNegotiable} />
                    </div>
                  </div>
                )}

                {/* STEP 7: SEARCH SETTINGS */}
                {step === 7 && (
                  <div className="space-y-5">
                    <div className="space-y-2">
                      <label className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Preferred Employment Types
                      </label>
                      <div className="flex flex-wrap gap-2">
                        {EMPLOYMENT_TYPES.map((type) => (
                          <button
                            key={type}
                            type="button"
                            onClick={() => toggleItem(employmentTypes, setEmploymentTypes, type)}
                            className={`rounded-xl border px-3.5 py-2 text-xs font-semibold cursor-pointer ${
                              employmentTypes.includes(type)
                                ? "border-emerald-500 bg-emerald-500/15 text-emerald-500"
                                : "border-slate-200 dark:border-slate-700"
                            }`}
                          >
                            {type}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-3">
                      <div className="space-y-1.5">
                        <label className="text-xs font-medium">Notice Period</label>
                        <Select value={noticePeriod} onChange={(e) => setNoticePeriod(e.target.value)}>
                          <option value="Immediate">Immediate</option>
                          <option value="15 days">15 Days</option>
                          <option value="30 days">30 Days</option>
                          <option value="60 days">60 Days</option>
                          <option value="90 days">90 Days</option>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-xs font-medium">Daily Application Limit</label>
                        <Select
                          value={String(dailyLimit)}
                          onChange={(e) => setDailyLimit(Number(e.target.value))}
                        >
                          <option value="5">5 jobs / day</option>
                          <option value="10">10 jobs / day (Recommended)</option>
                          <option value="20">20 jobs / day</option>
                          <option value="25">25 jobs / day</option>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-xs font-medium">Daily Search Time ({timezone})</label>
                        <Input
                          type="time"
                          value={scheduleTime}
                          onChange={(e) => setScheduleTime(e.target.value)}
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <label className="text-xs font-medium">Excluded Companies (Optional)</label>
                      <div className="flex gap-2">
                        <Input
                          placeholder="Company to exclude"
                          value={excludedCompanyInput}
                          onChange={(e) => setExcludedCompanyInput(e.target.value)}
                        />
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => {
                            if (!excludedCompanyInput.trim()) return;
                            setExcludedCompanies((p) =>
                              Array.from(new Set([...p, excludedCompanyInput.trim()]))
                            );
                            setExcludedCompanyInput("");
                          }}
                        >
                          Exclude
                        </Button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {excludedCompanies.map((c) => (
                          <Badge key={c} variant="rose" className="gap-1.5">
                            {c}
                            <button
                              type="button"
                              onClick={() =>
                                setExcludedCompanies(excludedCompanies.filter((x) => x !== c))
                              }
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </Badge>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* STEP 8: AUTOMATION CONSENT */}
                {step === 8 && (
                  <div className="space-y-5">
                    <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-5 space-y-2">
                      <div className="flex items-center gap-2 text-emerald-500 font-bold">
                        <Rocket className="h-5 w-5" />
                        <span>Your AI Job Hunter Is Ready.</span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        Configure your exact automation permissions below. By default, BENZWELL AI discovers jobs and prepares tailored resumes and cover letters automatically, while requiring your explicit activation for automatic submissions. Applications blocked by CAPTCHAs, login gates, or legal eligibility questions will wait for your review.
                      </p>
                    </div>

                    <div className="space-y-3">
                      <div className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 p-4">
                        <div>
                          <p className="text-sm font-semibold">Automatic Job Discovery</p>
                          <p className="text-xs text-slate-500">
                            Search authorized job boards and dream company career feeds daily.
                          </p>
                        </div>
                        <Switch checked={autoSearch} onCheckedChange={setAutoSearch} />
                      </div>

                      <div className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 p-4">
                        <div>
                          <p className="text-sm font-semibold">Automatic Document Preparation</p>
                          <p className="text-xs text-slate-500">
                            Generate job-specific resume versions, cover letters, and draft answers from verified facts.
                          </p>
                        </div>
                        <Switch checked={autoPrepare} onCheckedChange={setAutoPrepare} />
                      </div>

                      <div className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 p-4">
                        <div>
                          <p className="text-sm font-semibold">Automatic Application Submission</p>
                          <p className="text-xs text-slate-500">
                            Submit eligible applications automatically via supported official APIs or Smart Apply extension.
                          </p>
                        </div>
                        <Switch checked={autoApply} onCheckedChange={setAutoApply} />
                      </div>
                    </div>

                    <label className="flex items-start gap-3 rounded-xl border border-slate-200 dark:border-slate-800 p-4 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={consentChecked}
                        onChange={(e) => setConsentChecked(e.target.checked)}
                        className="mt-0.5 h-4 w-4 accent-emerald-500"
                      />
                      <span className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        I authorize BENZWELL AI to search jobs, tailor my verified resume without fabricating credentials, prepare cover letters, and submit only through permitted channels according to the switches above.
                      </span>
                    </label>
                  </div>
                )}

                {/* Navigation Footer */}
                <div className="flex items-center justify-between border-t border-slate-200 dark:border-slate-800 pt-5">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={step === 1}
                    onClick={() => setStep((s) => Math.max(1, s - 1))}
                  >
                    <ChevronLeft className="h-4 w-4" /> Previous
                  </Button>

                  {step < 8 ? (
                    <Button type="button" onClick={() => setStep((s) => Math.min(8, s + 1))}>
                      Continue <ChevronRight className="h-4 w-4" />
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="lg"
                      onClick={handleActivateAgent}
                      loading={saving}
                      disabled={!consentChecked}
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Activate My AI Job Hunter
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          </motion.div>
        </AnimatePresence>
      </main>
    </div>
  );
}
