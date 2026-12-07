import { z } from "zod";

const publicEnvSchema = z.object({
  NEXT_PUBLIC_APP_URL: z.string().url().optional().default("http://localhost:3000"),
  NEXT_PUBLIC_SUPABASE_URL: z.string().url().optional().or(z.literal("")),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().optional().or(z.literal("")),
});

const serverEnvSchema = publicEnvSchema.extend({
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional().or(z.literal("")),
  SUPERADMIN_BOOTSTRAP_EMAIL: z.string().email().optional().or(z.literal("")),
  SUPERADMIN_BOOTSTRAP_SECRET: z.string().optional().or(z.literal("")),
  APP_ENCRYPTION_KEY: z.string().optional().or(z.literal("")),
  OPENROUTER_API_KEY: z.string().optional().or(z.literal("")),
  OPENROUTER_DEFAULT_MODEL: z.string().optional().default(""),
  GROQ_API_KEY: z.string().optional().or(z.literal("")),
  GROQ_DEFAULT_MODEL: z.string().optional().default(""),
  GEMINI_API_KEY: z.string().optional().or(z.literal("")),
  GEMINI_DEFAULT_MODEL: z.string().optional().default(""),
  TELEGRAM_BOT_TOKEN: z.string().optional().or(z.literal("")),
  TELEGRAM_BOT_USERNAME: z.string().optional().or(z.literal("")),
  TELEGRAM_WEBHOOK_SECRET: z.string().optional().or(z.literal("")),
  CRON_SECRET: z.string().optional().or(z.literal("")),
  WORKER_SHARED_SECRET: z.string().optional().or(z.literal("")),
  QSTASH_TOKEN: z.string().optional().or(z.literal("")),
  QSTASH_CURRENT_SIGNING_KEY: z.string().optional().or(z.literal("")),
  QSTASH_NEXT_SIGNING_KEY: z.string().optional().or(z.literal("")),
  ADZUNA_APP_ID: z.string().optional().or(z.literal("")),
  ADZUNA_APP_KEY: z.string().optional().or(z.literal("")),
  USAJOBS_API_KEY: z.string().optional().or(z.literal("")),
  USAJOBS_USER_AGENT: z.string().optional().or(z.literal("")),
});

export type PublicEnv = z.infer<typeof publicEnvSchema>;
export type ServerEnv = z.infer<typeof serverEnvSchema>;

export function getPublicEnv(): PublicEnv {
  const parsed = publicEnvSchema.safeParse({
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL || "",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "",
  });
  return parsed.success
    ? parsed.data
    : {
        NEXT_PUBLIC_APP_URL: "http://localhost:3000",
        NEXT_PUBLIC_SUPABASE_URL: "",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
      };
}

export function getServerEnv(): ServerEnv {
  if (typeof window !== "undefined") {
    throw new Error("getServerEnv() cannot be called from client code.");
  }
  const parsed = serverEnvSchema.safeParse(process.env);
  if (parsed.success) return parsed.data;
  return {
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL || "",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "",
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY || "",
    SUPERADMIN_BOOTSTRAP_EMAIL: process.env.SUPERADMIN_BOOTSTRAP_EMAIL || "",
    SUPERADMIN_BOOTSTRAP_SECRET: process.env.SUPERADMIN_BOOTSTRAP_SECRET || "",
    APP_ENCRYPTION_KEY: process.env.APP_ENCRYPTION_KEY || "",
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY || "",
    OPENROUTER_DEFAULT_MODEL: process.env.OPENROUTER_DEFAULT_MODEL || "",
    GROQ_API_KEY: process.env.GROQ_API_KEY || "",
    GROQ_DEFAULT_MODEL: process.env.GROQ_DEFAULT_MODEL || "",
    GEMINI_API_KEY: process.env.GEMINI_API_KEY || "",
    GEMINI_DEFAULT_MODEL: process.env.GEMINI_DEFAULT_MODEL || "",
    TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN || "",
    TELEGRAM_BOT_USERNAME: process.env.TELEGRAM_BOT_USERNAME || "",
    TELEGRAM_WEBHOOK_SECRET: process.env.TELEGRAM_WEBHOOK_SECRET || "",
    CRON_SECRET: process.env.CRON_SECRET || "",
    WORKER_SHARED_SECRET: process.env.WORKER_SHARED_SECRET || "",
    QSTASH_TOKEN: process.env.QSTASH_TOKEN || "",
    QSTASH_CURRENT_SIGNING_KEY: process.env.QSTASH_CURRENT_SIGNING_KEY || "",
    QSTASH_NEXT_SIGNING_KEY: process.env.QSTASH_NEXT_SIGNING_KEY || "",
    ADZUNA_APP_ID: process.env.ADZUNA_APP_ID || "",
    ADZUNA_APP_KEY: process.env.ADZUNA_APP_KEY || "",
    USAJOBS_API_KEY: process.env.USAJOBS_API_KEY || "",
    USAJOBS_USER_AGENT: process.env.USAJOBS_USER_AGENT || "",
  };
}

export function isSupabaseConfigured(): boolean {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return Boolean(url && url.startsWith("https://") && anon && anon.length > 20);
}

export function isSupabaseAdminConfigured(): boolean {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return isSupabaseConfigured() && Boolean(serviceKey && serviceKey.length > 20);
}

export interface IntegrationStatusSummary {
  supabase: boolean;
  supabaseAdmin: boolean;
  encryptionConfigured: boolean;
  providers: {
    openrouter: boolean;
    groq: boolean;
    gemini: boolean;
  };
  telegram: boolean;
}

export function getIntegrationStatusSummary(): IntegrationStatusSummary {
  const env = getServerEnv();
  return {
    supabase: isSupabaseConfigured(),
    supabaseAdmin: isSupabaseAdminConfigured(),
    encryptionConfigured: Boolean(env.APP_ENCRYPTION_KEY && env.APP_ENCRYPTION_KEY.length >= 16),
    providers: {
      openrouter: Boolean(env.OPENROUTER_API_KEY),
      groq: Boolean(env.GROQ_API_KEY),
      gemini: Boolean(env.GEMINI_API_KEY),
    },
    telegram: Boolean(env.TELEGRAM_BOT_TOKEN),
  };
}
