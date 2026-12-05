import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { writeAuditLog } from "@/lib/supabase/admin";
import { ensureUserProfileExists } from "@/lib/supabase/profile";
import { ensurePrivateBucketExists } from "@/lib/supabase/storage";
import {
  ALLOWED_RESUME_MIME_TYPES,
  MAX_RESUME_BYTES,
  extractRawTextFromResumeBuffer,
  parseResumeWithAi,
} from "@/lib/resume/parser";

export async function POST(request: Request) {
  try {
    const supabase = await createSupabaseServerClient();
    if (!supabase) {
      return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });
    }

    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();
    if (authErr || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Please select a PDF or DOCX file." }, { status: 400 });
    }

    if (file.size === 0 || file.size > MAX_RESUME_BYTES) {
      return NextResponse.json(
        { error: "File size must be between 1 byte and 10 MB." },
        { status: 400 }
      );
    }

    const lowerName = file.name.toLowerCase();
    const isAllowedExt = lowerName.endsWith(".pdf") || lowerName.endsWith(".docx");
    if (!ALLOWED_RESUME_MIME_TYPES.has(file.type) && !isAllowedExt) {
      return NextResponse.json(
        { error: "Only PDF and DOCX resume files are supported." },
        { status: 400 }
      );
    }

    // Ensure private `resumes` bucket exists before uploading
    const bucketCheck = await ensurePrivateBucketExists("resumes");
    if (!bucketCheck.ok && bucketCheck.error) {
      // Log non-fatally; authenticated upload below will report exact storage status if missing
      console.warn("Bucket check warning:", bucketCheck.error);
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const rawText = await extractRawTextFromResumeBuffer(buffer, file.type, file.name);

    // Ensure profile exists in public.profiles before referencing resumes.user_id FK
    await ensureUserProfileExists(user, supabase);

    const { data: profile } = await supabase
      .from("profiles")
      .select("full_name, email, mobile")
      .eq("id", user.id)
      .maybeSingle();

    const parsed = await parseResumeWithAi({
      rawText,
      userId: user.id,
      fallbackProfile: {
        fullName: profile?.full_name,
        email: profile?.email,
        mobile: profile?.mobile,
      },
    });

    const resolvedMime =
      file.type ||
      (lowerName.endsWith(".pdf")
        ? "application/pdf"
        : "application/vnd.openxmlformats-officedocument.wordprocessingml.document");

    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    // Enforce user-isolated path: {user_id}/{filename}
    const storagePath = `${user.id}/${Date.now()}-${safeName}`;

    const { error: uploadErr } = await supabase.storage
      .from("resumes")
      .upload(storagePath, buffer, {
        contentType: resolvedMime,
        upsert: false,
      });

    if (uploadErr) {
      const hint = uploadErr.message.toLowerCase().includes("bucket")
        ? "Storage bucket 'resumes' not found. Run supabase/migrations/002_storage_setup.sql in Supabase SQL Editor or configure SUPABASE_SERVICE_ROLE_KEY."
        : `Storage upload failed: ${uploadErr.message}`;
      return NextResponse.json({ error: hint }, { status: 500 });
    }

    // Mark only THIS user's previous resumes non-primary
    await supabase
      .from("resumes")
      .update({ is_primary: false })
      .eq("user_id", user.id);

    const { data: resumeRow, error: dbErr } = await supabase
      .from("resumes")
      .insert({
        user_id: user.id,
        original_file_path: storagePath,
        file_name: file.name,
        file_size: file.size,
        mime_type: resolvedMime,
        extracted_content: rawText,
        structured_resume: parsed.structured,
        is_primary: true,
      })
      .select("*")
      .single();

    if (dbErr || !resumeRow) {
      await supabase.storage.from("resumes").remove([storagePath]);
      return NextResponse.json(
        { error: dbErr?.message || "Failed to save resume metadata." },
        { status: 500 }
      );
    }

    const { data: signed } = await supabase.storage
      .from("resumes")
      .createSignedUrl(storagePath, 900);

    await writeAuditLog({
      userId: user.id,
      action: "resume.uploaded",
      resourceType: "resume",
      resourceId: resumeRow.id,
      metadata: { fileName: file.name, usedAi: parsed.usedAi, provider: parsed.provider },
    });

    return NextResponse.json({
      success: true,
      resume: resumeRow,
      signedUrl: signed?.signedUrl ?? null,
      usedAi: parsed.usedAi,
      provider: parsed.provider,
      warning: parsed.warning ?? null,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Resume upload failed" },
      { status: 500 }
    );
  }
}

export async function GET() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });
  }
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: resumes, error } = await supabase
    .from("resumes")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const withUrls = await Promise.all(
    (resumes ?? []).map(async (r) => {
      const { data: signed } = await supabase.storage
        .from("resumes")
        .createSignedUrl(r.original_file_path, 900);
      return { ...r, signedUrl: signed?.signedUrl ?? null };
    })
  );

  return NextResponse.json({ resumes: withUrls });
}
