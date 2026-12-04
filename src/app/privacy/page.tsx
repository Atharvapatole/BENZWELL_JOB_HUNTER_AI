import Link from "next/link";
import { BrandLogo } from "@/components/ui/brand-logo";
import { Button } from "@/components/ui/button";

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#060B18] py-10 px-4">
      <div className="mx-auto max-w-3xl space-y-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1324] p-8">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
          <BrandLogo />
          <Link href="/">
            <Button variant="outline" size="sm">Back Home</Button>
          </Link>
        </div>
        <h1 className="text-2xl font-bold">BENZWELL AI — Privacy Policy</h1>
        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          BENZWELL AI processes your profile details, uploaded resumes, job preferences, and Telegram chat identifiers exclusively to discover relevant employment opportunities, prepare tailored application materials, submit applications you authorize, and deliver daily reports.
        </p>
        <section className="space-y-2 text-sm text-slate-600 dark:text-slate-300">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">1. Data Isolation & Storage</h2>
          <p>
            Resumes and tailored documents are stored in private Supabase Storage buckets protected by strict Row Level Security (RLS). Files are accessed only via short-lived signed URLs for your authenticated account.
          </p>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white pt-2">2. AI Processing & Honesty Policy</h2>
          <p>
            Configured AI providers (Groq, Google Gemini, OpenRouter) receive only the resume text and job descriptions needed for extraction, matching, and cover letter drafting. BENZWELL AI never fabricates experience, degrees, or credentials.
          </p>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white pt-2">3. Data Export & Account Deletion</h2>
          <p>
            You may export all stored profile, resume, preference, and application data as JSON or permanently delete your account and files from Account Settings at any time.
          </p>
        </section>
      </div>
    </div>
  );
}
