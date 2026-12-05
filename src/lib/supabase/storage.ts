import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export type PrivateBucketId = "resumes" | "resume-versions";

const BUCKET_CONFIG: Record<
  PrivateBucketId,
  { fileSizeLimit: number; allowedMimeTypes: string[] }
> = {
  resumes: {
    fileSizeLimit: 10 * 1024 * 1024,
    allowedMimeTypes: [
      "application/pdf",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ],
  },
  "resume-versions": {
    fileSizeLimit: 10 * 1024 * 1024,
    allowedMimeTypes: ["application/pdf", "text/markdown", "text/plain"],
  },
};

/**
 * Ensures a private Supabase Storage bucket exists before upload.
 * Uses the server-only service-role client so users cannot alter bucket policies.
 */
export async function ensurePrivateBucketExists(
  bucketId: PrivateBucketId
): Promise<{ ok: boolean; created?: boolean; error?: string }> {
  const admin = getSupabaseAdminClient();
  if (!admin) {
    return {
      ok: false,
      error: "SUPABASE_SERVICE_ROLE_KEY is missing; cannot auto-verify storage bucket.",
    };
  }

  const { data: existing, error: getErr } = await admin.storage.getBucket(bucketId);
  if (existing && !getErr) {
    return { ok: true, created: false };
  }

  const cfg = BUCKET_CONFIG[bucketId];
  const { error: createErr } = await admin.storage.createBucket(bucketId, {
    public: false,
    fileSizeLimit: cfg.fileSizeLimit,
    allowedMimeTypes: cfg.allowedMimeTypes,
  });

  if (createErr) {
    // Handle race where bucket was created concurrently
    if (createErr.message.toLowerCase().includes("already exists")) {
      return { ok: true, created: false };
    }
    return { ok: false, error: createErr.message };
  }

  return { ok: true, created: true };
}
