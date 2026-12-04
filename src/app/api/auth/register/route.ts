import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient, writeAuditLog } from "@/lib/supabase/admin";
import { checkRateLimit } from "@/lib/rate-limit";
import { isSupabaseConfigured } from "@/lib/env";

const registerSchema = z
  .object({
    fullName: z.string().trim().min(2, "Full name must be at least 2 characters").max(120),
    email: z.string().trim().email("Please enter a valid email address").toLowerCase(),
    mobile: z
      .string()
      .trim()
      .regex(/^\+?[0-9\s\-()]{7,20}$/, "Please enter a valid mobile number"),
    password: z
      .string()
      .min(8, "Password must be at least 8 characters")
      .max(128)
      .regex(/[A-Za-z]/, "Password must include at least one letter")
      .regex(/[0-9]/, "Password must include at least one number"),
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

export async function POST(request: Request) {
  try {
    if (!isSupabaseConfigured()) {
      return NextResponse.json(
        {
          error:
            "Setup Required: Supabase credentials (NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY) are not configured.",
        },
        { status: 503 }
      );
    }

    const ip = request.headers.get("x-forwarded-for") || "local";
    const rl = checkRateLimit(`register:${ip}`, 10, 15 * 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many registration attempts. Please try again later." },
        { status: 429 }
      );
    }

    const body = await request.json();
    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid input" },
        { status: 400 }
      );
    }

    const { fullName, email, mobile, password } = parsed.data;
    const supabase = await createSupabaseServerClient();
    if (!supabase) {
      return NextResponse.json({ error: "Supabase client unavailable" }, { status: 503 });
    }

    const admin = getSupabaseAdminClient();
    let userId: string | undefined;

    if (admin) {
      // Use Admin createUser with email_confirm: true so direct login always works
      // without email verification even if the Supabase project has confirm-email on.
      const { data: created, error: createErr } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: {
          full_name: fullName,
          mobile,
        },
      });

      if (createErr) {
        const msg = createErr.message.toLowerCase().includes("already")
          ? "An account with this email already exists. Please sign in."
          : createErr.message;
        return NextResponse.json({ error: msg }, { status: 400 });
      }
      userId = created.user?.id;

      // Sign in immediately to set session cookies
      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (signInErr) {
        return NextResponse.json({ error: signInErr.message }, { status: 400 });
      }
    } else {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { full_name: fullName, mobile },
        },
      });
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      if (!data.session) {
        return NextResponse.json(
          {
            error:
              "Account created, but Supabase Email Confirmation is currently enabled in your Supabase Auth settings. Disable 'Confirm email' in Supabase Dashboard or configure SUPABASE_SERVICE_ROLE_KEY for instant login.",
          },
          { status: 400 }
        );
      }
      userId = data.user?.id;
    }

    // Bootstrap superadmin if email matches SUPERADMIN_BOOTSTRAP_EMAIL
    const bootstrapEmail = process.env.SUPERADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase();
    if (admin && userId) {
      const updates: Record<string, unknown> = {
        full_name: fullName,
        email,
        mobile,
      };
      if (bootstrapEmail && bootstrapEmail === email) {
        updates.role = "superadmin";
      }
      await admin.from("profiles").upsert({ id: userId, ...updates });

      await writeAuditLog({
        userId,
        action: "user.registered",
        resourceType: "profile",
        resourceId: userId,
        metadata: { email, bootstrappedSuperadmin: bootstrapEmail === email },
      });
    }

    return NextResponse.json({
      success: true,
      userId,
      redirectTo: "/onboarding",
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Registration failed" },
      { status: 500 }
    );
  }
}
