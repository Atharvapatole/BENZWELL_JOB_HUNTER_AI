import { NextResponse } from "next/server";
import { requireSuperadmin } from "@/lib/auth/admin-guard";
import {
  clearQStashCredentials,
  getQStashLiveStatus,
  getQStashMaskedConfigStatus,
  saveQStashCredentials,
  testQStashConnection,
} from "@/lib/scheduler/qstash";
import { writeAuditLog } from "@/lib/supabase/admin";

export async function GET() {
  const guard = await requireSuperadmin();
  if (!guard.ok) return guard.response;
  const { admin } = guard;

  const [credentials, health] = await Promise.all([
    getQStashMaskedConfigStatus(admin),
    getQStashLiveStatus(admin),
  ]);

  return NextResponse.json({
    credentials,
    health,
  });
}

export async function POST(request: Request) {
  const guard = await requireSuperadmin();
  if (!guard.ok) return guard.response;
  const { admin, userId } = guard;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const action = String(body.action || "save");

  if (action === "save" || action === "update") {
    const res = await saveQStashCredentials({
      admin,
      userId,
      qstashToken:
        typeof body.qstash_token === "string" ? body.qstash_token : undefined,
      qstashCurrentSigningKey:
        typeof body.qstash_current_signing_key === "string"
          ? body.qstash_current_signing_key
          : undefined,
      qstashNextSigningKey:
        typeof body.qstash_next_signing_key === "string"
          ? body.qstash_next_signing_key
          : undefined,
    });

    if (!res.ok) {
      return NextResponse.json({ error: res.error || "Failed saving credentials" }, { status: 400 });
    }

    await writeAuditLog({
      userId,
      actorId: userId,
      action: "admin.qstash_credentials_updated",
      metadata: { updatedFields: res.updatedFields },
    });

    const credentials = await getQStashMaskedConfigStatus(admin);
    return NextResponse.json({
      success: true,
      updatedFields: res.updatedFields,
      credentials,
    });
  }

  if (action === "test") {
    const result = await testQStashConnection({
      admin,
      override: {
        qstashToken: typeof body.qstash_token === "string" ? body.qstash_token : undefined,
        qstashCurrentSigningKey:
          typeof body.qstash_current_signing_key === "string"
            ? body.qstash_current_signing_key
            : undefined,
        qstashNextSigningKey:
          typeof body.qstash_next_signing_key === "string"
            ? body.qstash_next_signing_key
            : undefined,
      },
    });

    await writeAuditLog({
      userId,
      actorId: userId,
      action: "admin.qstash_connection_tested",
      metadata: {
        ok: result.ok,
        qstashApi: result.qstashApi,
        signingKeys: result.signingKeys,
        schedulerRegistration: result.schedulerRegistration,
      },
    });

    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  }

  if (action === "clear") {
    await clearQStashCredentials(admin);
    await writeAuditLog({
      userId,
      actorId: userId,
      action: "admin.qstash_credentials_cleared",
    });
    const credentials = await getQStashMaskedConfigStatus(admin);
    return NextResponse.json({ success: true, credentials });
  }

  return NextResponse.json({ error: "Unsupported QStash admin action." }, { status: 400 });
}

export async function PUT(request: Request) {
  return POST(request);
}

export async function DELETE() {
  const guard = await requireSuperadmin();
  if (!guard.ok) return guard.response;
  const { admin, userId } = guard;

  await clearQStashCredentials(admin);
  await writeAuditLog({
    userId,
    actorId: userId,
    action: "admin.qstash_credentials_cleared",
  });
  const credentials = await getQStashMaskedConfigStatus(admin);
  return NextResponse.json({ success: true, credentials });
}
