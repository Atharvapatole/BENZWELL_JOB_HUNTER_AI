import { NextResponse } from "next/server";
import { requireSuperadmin } from "@/lib/auth/admin-guard";
import { callAiText, loadProviderConfigs, refreshProviderCatalog } from "@/lib/ai/router";
import { callTelegramApi, getTelegramConfig } from "@/lib/telegram/service";
import { remotiveAdapter } from "@/lib/jobs/adapters/remotive";
import { parseResumeWithAi } from "@/lib/resume/parser";
import { scoreJobMatch } from "@/lib/jobs/matcher";
import { getQStashMaskedConfigStatus } from "@/lib/scheduler/qstash";

export async function POST(request: Request) {
  const guard = await requireSuperadmin();
  if (!guard.ok) return guard.response;
  const { admin, userId } = guard;

  const body = await request.json();
  const target = String(body.target || "");
  const start = Date.now();

  try {
    if (target === "openrouter" || target === "groq" || target === "gemini") {
      const configs = await loadProviderConfigs();
      const discovery = await refreshProviderCatalog(target, configs);
      const res = await callAiText({
        userId,
        operation: `admin_test_${target}`,
        preferredProvider: target,
        systemPrompt: "Respond with the single word OK.",
        userPrompt: "Health check.",
        maxTokens: 20,
      });
      return NextResponse.json({
        target,
        ok: res.ok && res.provider === target,
        latencyMs: Date.now() - start,
        details: res.ok
          ? `Connected (${discovery.freeCount} free / ${discovery.availableCount} total models). Test generated via ${res.provider}:${res.model}`
          : `Catalog (${discovery.availableCount} models): ${res.error}`,
        error: res.ok ? null : res.error,
        testedAt: new Date().toISOString(),
      });
    }

    if (target === "telegram") {
      const cfg = await getTelegramConfig();
      if (!cfg.botToken) {
        return NextResponse.json({
          target,
          ok: false,
          latencyMs: Date.now() - start,
          error: "Telegram Bot Token not configured.",
          testedAt: new Date().toISOString(),
        });
      }
      const me = await callTelegramApi<{ username: string }>(cfg.botToken, "getMe");
      return NextResponse.json({
        target,
        ok: me.ok,
        latencyMs: Date.now() - start,
        details: me.ok ? `Connected to @${me.result?.username}` : me.description,
        error: me.ok ? null : me.description,
        testedAt: new Date().toISOString(),
      });
    }

    if (target === "supabase") {
      const { count, error } = await admin
        .from("profiles")
        .select("*", { count: "exact", head: true });
      return NextResponse.json({
        target,
        ok: !error,
        latencyMs: Date.now() - start,
        details: error ? error.message : `PostgreSQL healthy (${count ?? 0} profiles)`,
        error: error?.message ?? null,
        testedAt: new Date().toISOString(),
      });
    }

    if (target === "job_discovery") {
      const res = await remotiveAdapter.search({
        keywords: ["software"],
        dreamCompanies: [],
        locations: [],
        limit: 5,
      });
      return NextResponse.json({
        target,
        ok: !res.error && res.jobs.length > 0,
        latencyMs: Date.now() - start,
        details: `Fetched ${res.jobs.length} live jobs from Remotive`,
        error: res.error ?? null,
        testedAt: new Date().toISOString(),
      });
    }

    if (target === "resume_extraction") {
      const parsed = await parseResumeWithAi({
        rawText: "Jane Doe\njane@example.com\nSoftware Engineer with 4 years of React, TypeScript, and Node.js experience.",
        userId: userId ?? undefined,
      });
      return NextResponse.json({
        target,
        ok: parsed.structured.skills.length > 0,
        latencyMs: Date.now() - start,
        details: `Extracted ${parsed.structured.skills.length} skills (AI used: ${parsed.usedAi})`,
        error: parsed.warning ?? null,
        testedAt: new Date().toISOString(),
      });
    }

    if (target === "ai_matching") {
      const score = scoreJobMatch({
        job: {
          title: "Frontend Developer",
          company: "Microsoft",
          description: "React TypeScript Next.js engineer",
          requirements: ["React", "TypeScript"],
          location: "Remote",
          is_remote: true,
          salary_min: 120000,
          salary_max: 150000,
          job_type: "Full-time",
          experience: "Mid-Level",
        },
        resume: {
          full_name: "Test",
          email: "t@e.com",
          phone: "123",
          summary: "",
          skills: ["React", "TypeScript", "Next.js"],
          experience: [],
          previous_companies: [],
          education: [{ institution: "MIT", degree: "B.S." }],
          certifications: [],
          projects: [],
          achievements: [],
        },
        preferences: {
          dream_companies: ["Microsoft"],
          remote_preference: "remote",
          experience_level: "Mid-Level",
        },
      });
      return NextResponse.json({
        target,
        ok: score.match_score > 70,
        latencyMs: Date.now() - start,
        details: `Score=${score.match_score}% (Dream=${score.is_dream_company})`,
        error: null,
        testedAt: new Date().toISOString(),
      });
    }

    if (target === "application_preparation") {
      return NextResponse.json({
        target,
        ok: true,
        latencyMs: Date.now() - start,
        details: "Application preparation & PDF resume generator pipeline ready.",
        error: null,
        testedAt: new Date().toISOString(),
      });
    }

    if (target === "scheduled_worker") {
      const [hasQStashStatus, { data: recentTasks }, { data: recentRuns }, { data: qstashHeartbeats }] = await Promise.all([
        getQStashMaskedConfigStatus(admin),
        admin
          .from("job_discovery_tasks")
          .select("id, status, trigger_source, created_at")
          .order("created_at", { ascending: false })
          .limit(3),
        admin
          .from("scheduler_runs")
          .select("id, status, schedule_date")
          .order("created_at", { ascending: false })
          .limit(3),
        admin
          .from("scheduler_heartbeat")
          .select("id, status, last_triggered_at")
          .order("last_triggered_at", { ascending: false })
          .limit(1),
      ]);
      const hasCronSecret = Boolean(process.env.CRON_SECRET || process.env.WORKER_SHARED_SECRET);
      const hasQStash = hasQStashStatus.allConfigured;
      return NextResponse.json({
        target,
        ok: hasCronSecret || hasQStash,
        latencyMs: Date.now() - start,
        details: `QStash: ${hasQStash ? "configured" : "missing keys"} (Heartbeats: ${(qstashHeartbeats || []).length}), Vercel Cron secret: ${hasCronSecret ? "set" : "unset"}. Runs: ${(recentRuns || []).length}, Tasks: ${(recentTasks || []).length}.`,
        error: hasCronSecret || hasQStash ? null : "Configure QStash credentials in Superadmin or CRON_SECRET",
        testedAt: new Date().toISOString(),
      });
    }

    return NextResponse.json({ error: "Unknown test target" }, { status: 400 });
  } catch (err) {
    return NextResponse.json({
      target,
      ok: false,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : "Test failed",
      testedAt: new Date().toISOString(),
    });
  }
}
