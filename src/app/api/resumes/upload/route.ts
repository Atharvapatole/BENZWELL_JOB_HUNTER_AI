import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { writeAuditLog } from "@/lib/supabase/admin";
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

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const rawText = await extractRawTextFromResumeBuffer(buffer, file.type, file.name);

    const { data: profile } = await supabase
      .from("profiles")
      .select("full_name, email, mobile")
      .eq("id", user.id)
      .single();

    const parsed = await parseResumeWithAi({
      rawText,
      userId: user.id,
      fallbackProfile: {
        fullName: profile?.full_name,
        email: profile?.email,
        mobile: profile?.mobile,
      },
    });

    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const storagePath = `${user.id}/${Date.now()}-${safeName}`;

    const { error: uploadErr } = await supabase.storage
      .from("resumes")
      .upload(storagePath, buffer, {
        contentType:
          file.type ||
          (lowerName.endsWith(".pdf")
            ? "application/pdf"
            : "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
        upsert: false,
      });

    if (uploadErr) {
      return NextResponse.json(
        { error: `Storage upload failed: ${uploadErr.message}` },
        { status: 500 }
      );
    }

    // Mark previous resumes non-primary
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
        mime_type: file.type || "application/pdf",
        extracted_content: rawText,
        structured_resume: parsed.structured,
        is_primary: true,
      })
      .select("*")
      .single();

    if (dbErr || !resumeRow) {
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
