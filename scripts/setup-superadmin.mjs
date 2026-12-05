/**
 * Trusted server-side CLI to provision or promote the BENZWELL AI Superadmin account.
 * Usage:
 *   set SUPERADMIN_EMAIL=info@benzwell.in
 *   set SUPERADMIN_INITIAL_PASSWORD=<strong-password>
 *   node scripts/setup-superadmin.mjs
 *
 * Requires NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local or environment.
 */
import fs from "fs";
import path from "path";
import { createClient } from "@supabase/supabase-js";

function loadDotEnvLocal() {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[key]) process.env[key] = val;
  }
}

loadDotEnvLocal();

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const adminEmail = (process.env.SUPERADMIN_EMAIL || "info@benzwell.in").trim().toLowerCase();
const adminPassword = process.env.SUPERADMIN_INITIAL_PASSWORD;

if (!supabaseUrl || !serviceKey) {
  console.error("Error: NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.");
  process.exit(1);
}

const admin = createClient(supabaseUrl, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function main() {
  const { data: listData, error: listErr } = await admin.auth.admin.listUsers();
  if (listErr) throw listErr;

  let user = listData.users.find((u) => u.email?.toLowerCase() === adminEmail);

  if (!user) {
    if (!adminPassword || adminPassword.length < 8) {
      console.error(
        `User ${adminEmail} does not exist yet. Provide SUPERADMIN_INITIAL_PASSWORD (min 8 chars) to create it.`
      );
      process.exit(1);
    }
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email: adminEmail,
      password: adminPassword,
      email_confirm: true,
      user_metadata: { full_name: "BENZWELL Superadmin" },
    });
    if (createErr) throw createErr;
    user = created.user;
    console.log(`Created Supabase Auth user for ${adminEmail} (${user.id}).`);
  } else {
    console.log(`Found existing Supabase Auth user for ${adminEmail} (${user.id}).`);
  }

  const { error: upsertErr } = await admin.from("profiles").upsert({
    id: user.id,
    email: adminEmail,
    full_name: user.user_metadata?.full_name || "BENZWELL Superadmin",
    role: "superadmin",
    account_status: "active",
    onboarding_completed: true,
  });

  if (upsertErr) throw upsertErr;
  console.log(`Successfully assigned role='superadmin' to ${adminEmail}.`);
}

main().catch((err) => {
  console.error("Failed:", err.message || err);
  process.exit(1);
});
