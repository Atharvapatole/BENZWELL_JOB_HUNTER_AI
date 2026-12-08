import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient, writeAuditLog } from "@/lib/supabase/admin";
import { ensureInterviewPreparationForJob } from "@/lib/interview/generator";
import { loadSuperadminInterviewConfig } from "@/lib/interview/types";

const createPrepSchema = z.object({
  jobId: z.string().uuid().optional().nullable(),
  companyName: z.string().trim().min(1).max(160).optional(),
  companyWebsite: z.string().trim().max(300).optional().nullable(),
  jobTitle: z.string().trim().min(1).max(180).optional(),
  location: z.string().trim().max(120).optional().nullable(),
  jobDescription: z.string().max(10000).optional(),
  requiredSkills: z.array(z.string().trim().max(80)).max(30).optional(),
  difficulty: z.enum(["Beginner", "Intermediate", "Advanced", "Expert"]).optional(),
  questionCount: z.number().int().min(3).max(35).optional(),
  forceRegenerate: z.boolean().optional(),
  sendNotification: z.boolean().optional(),
});

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const parsed = createPrepSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid preparation request", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const admin = getSupabaseAdminClient();
  const client = admin ?? supabase;
  const adminConfig = await loadSuperadminInterviewConfig(admin);
  if (!adminConfig.enabled) {
    return NextResponse.json(
      { error: "Interview Coach is currently disabled by an administrator." },
      { status: 403 }
    );
  }

  if (!parsed.data.jobId && (!parsed.data.companyName || !parsed.data.jobTitle)) {
    return NextResponse.json(
      { error: "Select a job or provide both Company Name and Target Job Title." },
      { status: 400 }
    );
  }

  try {
    const result = await ensureInterviewPreparationForJob({
      admin: client,
      userId: user.id,
      jobId: parsed.data.jobId ?? null,
      companyName: parsed.data.companyName,
      companyWebsite: parsed.data.companyWebsite,
      jobTitle: parsed.data.jobTitle,
      location: parsed.data.location,
      jobDescription: parsed.data.jobDescription,
      requiredSkills: parsed.data.requiredSkills,
      difficulty: parsed.data.difficulty,
      questionCount: parsed.data.questionCount,
      generationSource: "manual",
      sendTelegramNotification: parsed.data.sendNotification ?? false,
    });

    if (result.skippedReason && !result.preparation) {
      return NextResponse.json({ error: result.skippedReason }, { status: 400 });
    }

    await writeAuditLog({
      userId: user.id,
      action: "interview.preparation_created",
      resourceType: "interview_preparation",
      resourceId: result.preparation?.id,
      metadata: {
        created: result.created,
        questionCount: result.questions.length,
        company: result.preparation?.company_name,
        jobTitle: result.preparation?.job_title,
      },
    });

    return NextResponse.json({
      success: true,
      created: result.created,
      preparation: {
        ...result.preparation,
        questions: result.questions,
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed generating interview preparation kit" },
      { status: 500 }
    );
  }
}
