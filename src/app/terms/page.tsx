import Link from "next/link";
import { BrandLogo } from "@/components/ui/brand-logo";
import { Button } from "@/components/ui/button";

export default function TermsPage() {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#060B18] py-10 px-4">
      <div className="mx-auto max-w-3xl space-y-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1324] p-8">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
          <BrandLogo />
          <Link href="/">
            <Button variant="outline" size="sm">Back Home</Button>
          </Link>
        </div>
        <h1 className="text-2xl font-bold">BENZWELL AI — Terms of Service</h1>
        <section className="space-y-3 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          <p>
            BENZWELL AI is an autonomous job search and application assistant. Match scores are analytical indicators and do not guarantee interviews or hiring outcomes.
          </p>
          <p>
            Automated submissions occur only when explicitly authorized by you and only on platforms with official APIs or permitted browser-assisted workflows. BENZWELL AI never bypasses CAPTCHAs, authentication gates, or platform terms.
          </p>
          <p>
            You remain responsible for verifying sensitive legal eligibility, work authorization, sponsorship, and demographic declarations before final submission.
          </p>
        </section>
      </div>
    </div>
  );
}
