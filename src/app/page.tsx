import Link from "next/link";
import {
  ArrowRight,
  Bot,
  Briefcase,
  CheckCircle2,
  FileText,
  Send,
  ShieldCheck,
  Sparkles,
  Target,
} from "lucide-react";
import { BrandLogo } from "@/components/ui/brand-logo";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { Badge } from "@/components/ui/primitives";

const FEATURES = [
  {
    icon: FileText,
    title: "AI Resume Intelligence",
    desc: "Upload PDF or DOCX once. Structured extraction preserves every real role, project, and credential—never fabricating history.",
  },
  {
    icon: Target,
    title: "Dream Company & Score Engine",
    desc: "Explainable 0–100 matching across skills, experience, location, salary, and your priority dream companies.",
  },
  {
    icon: Bot,
    title: "Daily Autonomous Discovery",
    desc: "Cloudflare Cron & modular job-source adapters scan authorized feeds, Greenhouse/Lever boards, and public APIs daily.",
  },
  {
    icon: Briefcase,
    title: "Tailored Applications & Smart Apply",
    desc: "Generates job-specific resume versions, cover letters, and Chrome Extension autofill with explicit approval safeguards.",
  },
  {
    icon: Send,
    title: "QR-Linked Telegram Reports",
    desc: "Scan a secure single-use QR code to connect Telegram and receive daily reports plus /status, /jobs, and /pause controls.",
  },
  {
    icon: ShieldCheck,
    title: "Zero-Fake-Action Guarantee",
    desc: "Every status, score, and submission reference is backed by real database records, RLS isolation, and audit logs.",
  },
];

export default function HomePage() {
  return (
    <div className="min-h-screen hero-grid-bg flex flex-col">
      <header className="sticky top-0 z-30 border-b border-slate-200/70 dark:border-slate-800/80 bg-white/80 dark:bg-[#060B18]/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
          <BrandLogo showSubtitle />
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
            <a href="#features" className="hover:text-emerald-500 transition">Capabilities</a>
            <a href="#workflow" className="hover:text-emerald-500 transition">How It Works</a>
            <Link href="/dashboard" className="hover:text-emerald-500 transition">Dashboard</Link>
            <Link href="/admin/login" className="hover:text-emerald-500 transition">Superadmin</Link>
          </nav>
          <div className="flex items-center gap-2.5">
            <ThemeToggle />
            <Link href="/login">
              <Button variant="ghost" size="sm">Sign In</Button>
            </Link>
            <Link href="/register">
              <Button variant="primary" size="sm">
                Start Free
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1">
        <section className="mx-auto max-w-7xl px-4 pt-16 pb-20 sm:px-6 lg:pt-24">
          <div className="mx-auto max-w-3xl text-center space-y-6">
            <Badge variant="emerald" className="px-3.5 py-1 text-xs">
              <Sparkles className="h-3.5 w-3.5" />
              Your AI Job Hunter Works Every Day
            </Badge>

            <h1 className="text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white sm:text-6xl leading-[1.08]">
              Upload Your Resume. Tell Us Your Dream Job.{" "}
              <span className="emerald-gradient-text">Let AI Find and Apply.</span>
            </h1>

            <p className="mx-auto max-w-2xl text-base sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed">
              BENZWELL AI discovers genuine roles daily across authorized APIs and company career boards, scores every match transparently, prepares tailored resumes and cover letters, and delivers real-time Telegram reports.
            </p>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
              <Link href="/register" className="w-full sm:w-auto">
                <Button size="lg" className="w-full sm:w-auto">
                  Activate Your AI Job Hunter
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
              <Link href="/login" className="w-full sm:w-auto">
                <Button variant="outline" size="lg" className="w-full sm:w-auto">
                  Sign In to Dashboard
                </Button>
              </Link>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 pt-4 text-xs text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-500" /> Free with centrally managed AI quotas
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-500" /> Strict Supabase RLS data isolation
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-500" /> Chrome Smart Apply Extension included
              </span>
            </div>
          </div>

          <div id="features" className="mt-20 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => {
              const Icon = f.icon;
              return (
                <div
                  key={f.title}
                  className="group rounded-2xl border border-slate-200/80 dark:border-slate-800/90 bg-white/90 dark:bg-[#0B1324]/90 p-6 transition hover:border-emerald-500/40 hover:shadow-lg hover:shadow-emerald-500/5"
                >
                  <div className="mb-4 inline-flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-500 ring-1 ring-emerald-500/25">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                    {f.title}
                  </h3>
                  <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    {f.desc}
                  </p>
                </div>
              );
            })}
          </div>

          <section id="workflow" className="mt-20 rounded-3xl border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-[#0B1324]/80 p-8 sm:p-10">
            <div className="max-w-2xl">
              <h2 className="text-2xl font-bold text-slate-900 dark:text-white">
                Three Steps to Autonomous Job Hunting
              </h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                Built for accuracy, user consent, and zero fabricated credentials.
              </p>
            </div>
            <div className="mt-8 grid gap-6 md:grid-cols-3">
              {[
                {
                  step: "01",
                  title: "Upload & Verify Resume",
                  desc: "Upload PDF or DOCX. AI structures your history into verifiable JSON that you can edit before any application.",
                },
                {
                  step: "02",
                  title: "Set Dream Jobs & Rules",
                  desc: "Describe ideal roles, pick dream companies, configure salary, locations, daily limits, and automation consent.",
                },
                {
                  step: "03",
                  title: "Connect Telegram & Launch",
                  desc: "Scan the single-use QR code to link Telegram and receive daily discovery, match, and application reports.",
                },
              ].map((item) => (
                <div key={item.step} className="rounded-2xl border border-slate-200/70 dark:border-slate-800/80 p-5 bg-slate-50/70 dark:bg-[#070D1B]">
                  <span className="font-mono text-xs font-bold text-emerald-500">STEP {item.step}</span>
                  <h3 className="mt-2 font-semibold text-slate-900 dark:text-white">{item.title}</h3>
                  <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">{item.desc}</p>
                </div>
              ))}
            </div>
          </section>
        </section>
      </main>

      <footer className="border-t border-slate-200/70 dark:border-slate-800/80 py-6 px-4">
        <div className="mx-auto flex max-w-7xl flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <p>© {new Date().getFullYear()} BENZWELL AI. All rights reserved.</p>
          <div className="flex items-center gap-4">
            <Link href="/privacy" className="hover:text-emerald-500">Privacy Policy</Link>
            <Link href="/terms" className="hover:text-emerald-500">Terms of Service</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
