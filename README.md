# BENZWELL AI — Autonomous AI Job Search & Application Platform

> **"Upload Your Resume. Tell Us Your Dream Job. Let AI Find and Apply."**
> *Your AI Job Hunter Works Every Day.*

BENZWELL AI is a full-stack autonomous AI job discovery, matching, resume tailoring, application tracking, and Telegram reporting platform built with **Next.js App Router**, **TypeScript**, **Tailwind CSS**, **Supabase (Auth, PostgreSQL, Private Storage, RLS)**, **Groq / Google Gemini / OpenRouter AI Router**, **Cloudflare Workers & Cron Triggers**, and a **Manifest V3 Chrome Smart Apply Extension**.

---

## Core Architecture

- **Authentication (`/register`, `/login`, `/forgot-password`)**: Supabase Auth with Full Name, Email, Mobile Number, and Password (no OTP, no Google login, no email verification gates).
- **8-Step Onboarding Wizard (`/onboarding`)**:
  - PDF/DOCX resume upload to private Supabase Storage + factual AI/deterministic JSON extraction (`unpdf` + `mammoth`).
  - Conversational AI job description parser (`/api/ai/parse-preferences`).
  - Dream company prioritization, multi-location + remote/hybrid/onsite rules, salary expectations, daily limits, and explicit automation consent.
- **Modular Job Discovery Engine (`src/lib/jobs/`)**:
  - Live public adapters for **Remotive**, **Arbeitnow**, **The Muse**, **Greenhouse Employer Boards**, **Lever Employer Boards**, and **Adzuna** (when API keys are set), plus custom Job URL importing.
  - Normalized URL & `(source, source_job_id)` deduplication.
- **Explainable Matching Engine (`src/lib/jobs/matcher.ts`)**:
  - Scores 0–100 across skills, experience, education, location/remote fit, salary compatibility (tolerant of undisclosed salaries), and dream company priority.
- **Truthful Application & Resume Studio (`src/lib/applications/engine.ts`)**:
  - Never fabricates experience, degrees, or credentials.
  - Generates job-tailored `.pdf` resumes (`pdf-lib`) in private `resume-versions` storage, personalized cover letters, and draft application answers flagging sensitive legal/eligibility questions for user confirmation.
- **Centralized Telegram Integration (`/api/telegram/*`)**:
  - Superadmin configures one centralized Telegram Bot Token and Webhook URL/Secret.
  - Users connect via cryptographically random single-use `BW-...` tokens stored as SHA-256 hashes with a 10-minute expiration (`https://t.me/<BOT>?start=<TOKEN>`), QR code, and automatic connection detection.
  - Prevents linking one Telegram account to multiple BENZWELL accounts simultaneously and guards webhooks with `X-Telegram-Bot-Api-Secret-Token`.
  - Supports `/start`, `/status`, `/report`, `/jobs`, `/applications`, `/pause`, `/resume`, `/help` and deduplicated DB-backed daily reports.
- **Superadmin Control Plane (`/admin`)**:
  - Manage Groq / Gemini / OpenRouter API keys (AES-256-GCM encrypted in `admin_settings`), models, priorities, Telegram webhook registration, job sources, user management, global pause switch, audit logs, and 10 live diagnostic test tools.
- **Automation Infrastructure (`cloudflare-worker/` & `/api/cron/daily`)**:
  - Cloudflare Worker Cron Triggers (`0 7 * * *` discovery, `0 20 * * *` Telegram reporting) + Cloudflare Queues with idempotency keys, task locking, retries, and dead-letter handling.
- **BENZWELL AI Smart Apply Extension (`chrome-extension/`)**:
  - Manifest V3 extension supporting Greenhouse & Lever autofill with explicit CAPTCHA detection and manual review.

---

## 1. Environment Setup

Copy `.env.example` to `.env.local` and fill in your credentials:

```bash
cp .env.example .env.local
```

### Required Credentials
- `NEXT_PUBLIC_SUPABASE_URL` & `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` (server-side only, never exposed to client)
- `APP_ENCRYPTION_KEY` (32+ char random secret for AES-256-GCM encryption of admin-saved keys)
- `SUPERADMIN_BOOTSTRAP_EMAIL` and/or `SUPERADMIN_BOOTSTRAP_SECRET`
- `CRON_SECRET` / `WORKER_SHARED_SECRET`

### Optional Credentials (can also be configured in Superadmin Panel)
- `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY` (can be saved encrypted in **Superadmin -> QStash & Automation -> Upstash QStash Configuration & Credentials** or set as Vercel environment variables)
- `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`
- `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET`
- `ADZUNA_APP_ID`, `ADZUNA_APP_KEY`

---

## 2. Supabase Database, Storage & Superadmin Setup

1. Create a Supabase project.
2. In **Authentication -> Providers -> Email**, disable **Confirm email** so users log in immediately after registration (or keep `SUPABASE_SERVICE_ROLE_KEY` configured—`/api/auth/register` handles instant confirmation automatically).
3. In **Authentication -> URL Configuration**, add your app's callback URL to **Redirect URLs**:
   - `http://localhost:3000/auth/callback`
   - `https://your-production-domain.vercel.app/auth/callback`
4. Open **Supabase SQL Editor** and execute the migrations **strictly in order**:
   1. `supabase/migrations/001_initial_schema.sql` (tables, indexes, triggers, seed configs)
   2. `supabase/migrations/002_storage_setup.sql` (creates private `resumes` and `resume-versions` buckets; if `NOTICE` indicates `storage.objects` policies were skipped, add the 4 policies in **Supabase Dashboard -> Storage -> Policies** using `auth.uid()::text = (storage.foldername(name))[1]`)
   3. `supabase/migrations/003_security_policies.sql` (`is_superadmin()`, role-escalation guard trigger, and all table RLS policies)
   4. `supabase/migrations/004_ai_model_discovery.sql` (dynamic AI model catalogue `ai_models`, task routing `ai_task_preferences`, and `FREE MODE` routing policy)
   5. `supabase/migrations/005_telegram_verification.sql` (Telegram account uniqueness indexes, single-use token invalidation columns, and atomic `verify_and_connect_telegram` RPC)
   6. `supabase/migrations/006_job_relevance_and_scheduler.sql` (7-factor match subscores & eligibility columns, `job_discovery_tasks` queue, `scheduler_runs`, `claim_next_discovery_task` RPC, and `Asia/Kolkata` 08:00 scheduler defaults)
   7. `supabase/migrations/007_qstash_scheduler.sql` (Upstash QStash `user_job_schedules`, `scheduled_job_runs` with unique `(user_id, execution_date)` constraint, `scheduler_heartbeat`, `job_execution_logs`, and `claim_scheduled_job_run` RPC)
5. **Superadmin Panel (`/admin`)**:
   - Opens directly at `/admin` without requiring user-account creation or login.
   - For production security, protect `/admin` at your network/deployment edge (for example, Vercel Deployment Protection or Cloudflare Access).

---

## 3. Local Development & Testing

```bash
npm install --legacy-peer-deps
npm run typecheck
npm run lint
npm test
npm run build
npm run dev
```

---

## 4. Deployment

### Next.js App & Upstash QStash Central Scheduler (Vercel Production)
1. Push repository to GitHub (private) and import into Vercel.
2. Set all required environment variables from `.env.example` in **Vercel Project Settings -> Environment Variables**, including:
   - `NEXT_PUBLIC_APP_URL` (e.g. `https://benzwelljobhunter.vercel.app`)
   - `QSTASH_TOKEN` (from [Upstash Console -> QStash](https://console.upstash.com/qstash))
   - `QSTASH_CURRENT_SIGNING_KEY` and `QSTASH_NEXT_SIGNING_KEY`
   - `CRON_SECRET` (random 32+ char hex secret — also secures Vercel fallback crons & `/api/scheduler/register`)
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `APP_ENCRYPTION_KEY`
3. **Configure Credentials & Register Central QStash Schedule:**
   - Open **Superadmin (`/admin`) -> QStash & Automation -> Upstash QStash Configuration & Credentials**, enter `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`, and `QSTASH_NEXT_SIGNING_KEY` (encrypted server-side in `admin_settings`), and click **Save Configuration** then **Test Connection**. (Alternatively, set them in Vercel Environment Variables.)
   - Under **Upstash QStash Central Scheduler**, click **Register / Sync Central QStash Schedule** (or call `POST /api/scheduler/register`).
   - This idempotently creates ONE QStash recurring schedule (`scheduleId: "benzwell-central-daily-trigger"`, cron `"* * * * *"`) calling `/api/scheduler/trigger`. Every minute, `/api/scheduler/trigger` verifies the `Upstash-Signature` header via `@upstash/qstash` `Receiver`, evaluates every user's configured time + IANA timezone (default `08:00 Asia/Kolkata`), prevents duplicate local-date executions via `uq_scheduled_job_runs_user_date`, recovers missed runs, and publishes per-user background jobs to `/api/scheduler/execute`.
4. **Vercel Cron Fallback (`vercel.json`):**
   - Fallback crons remain configured at `/api/cron/daily-job-search` (`30 2 * * *`) and `/api/cron/retry-and-catchup` (`0 8 * * *`), compatible with both Vercel Hobby (2 daily crons) and Pro plans.
5. In Superadmin -> **Telegram Config**, click **Save Configuration** and **Register Webhook**.

### Cloudflare Worker (Optional External Scheduler & Durable Queue)
If you host on Vercel Hobby and want sub-minute precision or high-concurrency background queue processing:
```bash
cd cloudflare-worker
npx wrangler queues create benzwell-job-tasks
npx wrangler queues create benzwell-job-tasks-dlq
npx wrangler secret put WORKER_SHARED_SECRET   # Must match Vercel CRON_SECRET or WORKER_SHARED_SECRET
npx wrangler deploy
```

### Troubleshooting Daily Automation & Job Matching
- **"Complete Resume & Profile Setup Required" on Scan Jobs Now:** Upload a PDF/DOCX resume in Onboarding or Resume Studio and add target job titles/skills so discovery never runs with blank defaults.
- **Cron endpoint returns `401 Unauthorized cron trigger`:** Verify `CRON_SECRET` is configured identically in Vercel Environment Variables and redeploy so Vercel injects the Bearer header.
- **Jobs missing from main feed:** Jobs scoring under `50/100` or failing eligibility (location/experience/excluded/expired) are hidden from the main feed; enable **Show <50% / Filtered** in the Jobs view to inspect filtered results.
npx wrangler queues create benzwell-job-tasks
npx wrangler queues create benzwell-job-tasks-dlq
npx wrangler secret put WORKER_SHARED_SECRET
npx wrangler deploy
```

### Chrome Smart Apply Extension
1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select `chrome-extension/`.
3. Sign in to BENZWELL AI in Chrome, open the extension popup, click **Sync Ready Applications & Profile**, and autofill supported Greenhouse/Lever forms.

---

## 5. BENZWELL AI 3D Career Agent & Interview Coach

- **Migrations:** Run `supabase/migrations/008_interview_coach.sql`, `supabase/migrations/009_live_avatar_voice_coach.sql`, and `supabase/migrations/010_career_agent_3d.sql` in the Supabase SQL Editor.
- **3D AI Career Agent (`dashboard -> 3D AI Career Agent`):**
  - **Real-Time Three.js 3D Avatar:** Futuristic holographic metallic/glass digital companion with blinking, breathing, head tracking, 7 animated states (`IDLE`, `LISTENING`, `THINKING`, `SPEAKING`, `SUCCESS`, `ERROR`, `PAUSED`), Web Audio formant/viseme jaw & lip synchronization, replaceable GLB/GLTF morph-target loader, GPU Performance Mode (`high`, `balanced`, `performance`), and automatic WebGL -> 2D Safe Fallback.
  - **Live Supabase Career Intelligence:** Connected directly to your resume, job matches, missing skills, hiring companies, applications tracker, and daily reports without fabricating contacts or listings.
- **Features:**
  - **Pre-Interview Setup & Live Avatar Room:** Choose Male or Female animated AI coach, 13+ spoken interview languages (`English`, `Hindi`, `Marathi`, `Spanish`, `French`, `German`, `Portuguese`, `Arabic`, `Japanese`, `Chinese`, `Bengali`, `Tamil`, `Telugu`), type (`HR`, `Technical`, `Behavioral`, `Managerial`, `General`, `Custom`), industry, experience level (`Fresher`–`Experienced`), difficulty (`Easy`–`Hard`), duration (`10`–`45` min), optional camera preview, and voice-first + text-fallback meeting controls.
  - **Real-Time Lip-Sync & State Machine:** Genuine 2D animated human interviewer with eye blinks, breathing, head nods, and SpeechSynthesis / Web Audio amplitude lip-sync governed by a strict state machine (`INITIALIZING`, `READY`, `COACH_SPEAKING`, `WAITING_FOR_USER`, `USER_SPEAKING`, `TRANSCRIBING`, `AI_THINKING`, `FOLLOW_UP`, `INTERVIEW_COMPLETED`, `ERROR`).
  - **Conversational AI & PDF Report:** OpenRouter -> Groq -> Gemini dynamic questioning and follow-ups, 6-dimension performance report strictly computed from answered turns, and downloadable PDF export (`/api/interview/sessions/[id]/report-pdf`).
  - **Preparation Kits, Question Library, Calendar & QStash Reminders:** Auto-generated (deduplicated per user & job) on qualifying job discovery/application, STAR Method Coach, timezone/DST-safe calendar scheduling, and Telegram notifications.
  - **Superadmin Controls:** Configure global flags, TTS/STT/Avatar providers, server-encrypted API keys (`interview_voice_secrets`), supported languages, voice rate, and monitor generation/reminder errors from **Superadmin (`/admin`) -> Interview Coach**.
