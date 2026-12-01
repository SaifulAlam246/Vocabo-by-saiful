# Supabase Integration & Setup Guide — Saiful's Vocab

This guide explains how to connect **Saiful's Vocab** to Supabase PostgreSQL so all vocabulary content (Parts, Lessons, Vocabulary Words, Stories, Bangla Summaries, and Story Word Reviews) is shared across every device, while Admin CRUD operations are protected by Supabase Authentication and PostgreSQL Row Level Security (RLS).

---

## 1. Create a Supabase Project

1. Sign in to [https://supabase.com](https://supabase.com) and click **New Project**.
2. Choose your organization, give the project a name (for example, `vocabo-by-saiful`), set a strong database password, and select a region close to your users (e.g., Singapore `ap-southeast-1` or Mumbai `ap-south-1`).
3. Wait ~1–2 minutes for the database and Auth services to provision.

---

## 2. Run the SQL Schema & RLS Migration

1. Open your Supabase project dashboard.
2. Go to **SQL Editor** → **New query**.
3. Copy the entire contents of `supabase/migrations/001_vocabo_schema.sql` from this repository and paste it into the SQL Editor.
4. Click **Run**.
5. Verify in **Table Editor** (or by running `supabase/migrations/002_verify_setup.sql` in **SQL Editor**) that all 6 tables exist with **RLS enabled**:
   - `public.admin_users`
   - `public.parts`
   - `public.lessons`
   - `public.vocabulary_words`
   - `public.stories`
   - `public.story_word_reviews`
6. You can also verify readiness directly inside the app via **Settings → Verify Database Tables**.

---

## 3. Create Your First Admin Account & Assign Admin Permissions

Public visitors can read vocabulary without logging in. Only users listed in `public.admin_users` can insert, update, or delete shared vocabulary data. Regular users cannot add themselves to `admin_users` because `admin_users` has no public/client write policies.

### Step A — Create Your Auth User
1. In the Supabase Dashboard, go to **Authentication** → **Users**.
2. Click **Add user** → **Create new user**.
3. Enter your email address and a strong password, check **Auto Confirm User**, and click **Create user**.

*(Optional security hardening: In **Authentication** → **Sign In / Providers** → **Email**, you can disable public sign-ups if you only want your Admin account to exist.)*

### Step B — Assign Admin Role in SQL Editor
Run the following query in **SQL Editor** (replace `your-email@example.com` with your exact Admin email):

```sql
INSERT INTO public.admin_users (user_id, email, role)
SELECT id, email, 'admin'
FROM auth.users
WHERE email = 'your-email@example.com'
ON CONFLICT (user_id) DO NOTHING;
```

Verify your admin record:

```sql
SELECT user_id, email, role, created_at FROM public.admin_users;
```

---

## 4. Configure Environment Variables (Local & Vercel)

### Required Variables
Only use the **Project URL** and the **anon / publishable key** in the frontend.
**NEVER put the `service_role` key in `.env`, Vite environment variables, or frontend code.**

1. In Supabase Dashboard, go to **Project Settings** → **API** (or **API Keys**).
2. Copy:
   - **Project URL** → `VITE_SUPABASE_URL`
   - **anon public** (or **publishable**) key → `VITE_SUPABASE_ANON_KEY`

### Local Development Setup
Create a `.env` file in the project root (`.env` is already ignored by `.gitignore`):

```env
VITE_SUPABASE_URL="https://your-project-ref.supabase.co"
VITE_SUPABASE_ANON_KEY="your-supabase-anon-or-publishable-key"
```

### Vercel Deployment Setup
1. Open your project in the **Vercel Dashboard**.
2. Go to **Settings** → **Environment Variables**.
3. Add both variables for **Production**, **Preview**, and **Development**:
   - `VITE_SUPABASE_URL` = your Supabase Project URL
   - `VITE_SUPABASE_ANON_KEY` = your Supabase anon / publishable key
4. Redeploy your project (or push to your connected Git branch) so Vite bundles the environment variables.

*(Also add your Vercel domain `https://vocabo-by-saiful.vercel.app` under Supabase **Authentication** → **URL Configuration** → **Site URL** & **Redirect URLs**.)*

---

## 5. Migrate Your Existing Vocabulary Data Safely

Before migrating, make sure you open the app on the browser/device that currently holds your existing lessons in `localStorage`.

1. Open your deployed or local **Saiful's Vocab** app.
2. In the sidebar footer (or **Settings**), click **Admin Login** and sign in with your Supabase Admin email & password.
3. Open **Admin Dashboard** → **Migrate Local Data**.
4. **First, click "Download Full JSON Backup"** to save a complete safety copy of your local data.
5. Inspect the detected local counts (Parts, Lessons, Words, Stories, Summaries, Reviews).
   - If you are migrating from an exported backup file on another browser, you can also load that `.json` file directly in the migration panel.
6. Keep the conflict mode on **Skip Existing Lessons (Safe Default)** so re-running never creates duplicate records.
7. Click **Migrate Local Data to Supabase**.
8. Wait for the **Migration Report** and verify that:
   - Migrated Parts, Lessons, and Words counts match your expected totals.
   - Failed records = `0`.
   - Your original local data remains intact on your browser (nothing is deleted automatically).

---

## 6. Testing Public Read Access & Admin Security

### Test Public Visitor Experience (Incognito / Logged Out)
1. Open the app in an **Incognito / Private browser window**.
2. Confirm that **Admin Dashboard**, **Add New Lesson**, **Edit**, and **Delete** controls are NOT visible.
3. Confirm that all Parts, Lessons, Vocabulary Words, Stories, Bangla Summaries, and Story Word Reviews load from Supabase.
4. Test **Flashcards**, **Quiz**, **Daily Revision**, **Reading Mode**, **Favorites**, and **Progress Tracker**—personal learning progress stays isolated per browser/device.

### Test RLS Write Protection (Direct API Check)
Run a quick `curl` check against your Supabase REST endpoint with only the anon key (no admin session) to verify unauthorized writes are rejected:

```bash
curl -X POST "https://YOUR-PROJECT-REF.supabase.co/rest/v1/parts" \
  -H "apikey: YOUR_ANON_KEY" \
  -H "Authorization: Bearer YOUR_ANON_KEY" \
  -H "Content-Type: application/json" \
  -d '{"part_number": 999, "title": "Unauthorized"}'
```

Expected response: HTTP `401` or `403` (`new row violates row-level security policy for table "parts"`).

### Test Admin CRUD & Cross-Device Sync
1. Sign in as Admin on Device A, add or edit a lesson in **Admin Dashboard** or **Add New Lesson**.
2. Open Device B (or an Incognito window) and refresh: the new/updated lesson and words appear immediately from Supabase.

---

## 7. Build & Deploy

```bash
npm install
npm run lint
npm run build
```

Push changes to GitHub and trigger a Vercel production deployment (`vercel --prod` or automatic Git deploy).

---

## 8. Migration `005_user_progress_sync.sql` (Cloud Progress Sync & 30-Day Session Enforcement)

Run all migrations in order in the Supabase **SQL Editor** (`001` through `005`), specifically including:

- `supabase/migrations/005_user_progress_sync.sql`

This additive migration:
1. Creates `public.user_learning_progress` with strict owner-only Row Level Security (`auth.uid() = user_id`) so each learner's vocabulary progress, favorites, quiz/revision/reading history, Sentence Structures mastery, Practice Studio sessions, and settings sync across browser reloads and devices without modifying shared vocabulary tables or existing Admin policies.
2. Creates the `SECURITY DEFINER` RPC `public.get_current_session_age_status()` (callable only by `authenticated` users) so server-side API endpoints validate that regular users' login sessions have not exceeded the strict **30-day (720-hour)** maximum session lifetime.

---

## 9. Supabase Auth URL Configuration (Required for Gmail Confirmation & Password Reset)

To ensure clicking a verification link inside Gmail (desktop or mobile) redirects back to `/auth/callback` cleanly instead of failing or landing on `localhost`:

1. Open Supabase Dashboard → **Authentication** → **URL Configuration**.
2. Set **Site URL** to your production Vercel URL:
   ```text
   https://vocabo-by-saiful.vercel.app
   ```
   *(Replace with your exact production domain if different.)*
3. Add ALL of the following under **Redirect URLs**:
   ```text
   https://vocabo-by-saiful.vercel.app/auth/callback
   https://vocabo-by-saiful.vercel.app/reset-password
   https://vocabo-by-saiful.vercel.app/**
   http://localhost:3000/auth/callback
   http://localhost:3000/reset-password
   ```
4. Click **Save**.

---

## 10. Custom SMTP & Auth Email Rate Limits (Prevents "Too many signup attempts")

Supabase's default built-in email sender enforces very low project-wide limits (~2–3 emails/hour total across all users), which quickly triggers `"Too many signup attempts"` in production.

### Configure Custom SMTP (Recommended for Production)
1. Create an SMTP credential from a dedicated transactional provider such as **Resend** (free tier 3,000 emails/month), **Postmark**, **SendGrid**, or **Brevo**.
2. In Supabase Dashboard → **Project Settings** → **Authentication** → **SMTP Settings**:
   - Enable **Enable Custom SMTP**.
   - **Sender email**: e.g. `noreply@yourdomain.com` (verified domain in your SMTP provider).
   - **Sender name**: `Saiful's Vocab`
   - **Host / Port / Username / Password**: from your SMTP provider (e.g. Resend SMTP `smtp.resend.com`, port `465` or `587`, username `resend`, password `<RESEND_API_KEY>`).
   - **Minimum interval per user**: `60` seconds (matches the frontend cooldown).
3. In **Authentication** → **Rate Limits**:
   - After enabling Custom SMTP, increase **Rate limit for sending emails** (default `2/hour` with built-in SMTP) to `30/hour` or higher for production signups and password resets.

---

## 11. Strict 30-Day Automatic Session Expiration

Regular user sessions automatically expire **30 days (720 hours)** after initial sign-in (`loginAt`), regardless of page refreshes, browser restarts, **Remember Me**, token refreshes, or continuous activity.

- **Client enforcement**: Tracks `{ userId, startedAtMs, sessionId }` per login and checks lifetime on initialization, focus/visibility, route navigation, and every 60 seconds.
- **Server enforcement**: `GET /api/auth/session` and all protected learner `/api/*` endpoints (`/api/practice-studio/*`, `/api/sentence-practice/evaluate`) verify session age via `get_current_session_age_status()` / `last_sign_in_at` and return HTTP `401` (`"Your 30-day session has expired. Please log in again."`) once 30 days elapse.
- **Admin accounts preserved**: Existing Admin accounts in `public.admin_users` retain their existing Admin Login flow and Admin API access uninterrupted.

---

## 12. Enable Google Sign-In (Google Cloud OAuth + Supabase Setup)

> **Verified current status:** Querying `https://fshucvoqdsnynogytaqy.supabase.co/auth/v1/settings` confirms `"google": false`. You must enable the Google provider in Supabase and configure Google Cloud OAuth credentials before live Google login will complete in production.

### Step A — Create Google OAuth 2.0 Credentials in Google Cloud Console
1. Open [Google Cloud Console → APIs & Services → Credentials](https://console.cloud.google.com/apis/credentials).
2. Configure your **OAuth consent screen** (External, App name: `Saiful's Vocab`, User support email & Developer contact email).
3. Click **Create Credentials** → **OAuth client ID** → Application type: **Web application**.
4. Under **Authorized JavaScript origins**, add:
   ```text
   https://vocabo-by-saiful.vercel.app
   http://localhost:3000
   ```
5. Under **Authorized redirect URIs**, add your **Supabase OAuth callback URL** (this goes to Supabase Auth, NOT directly to Vercel):
   ```text
   https://fshucvoqdsnynogytaqy.supabase.co/auth/v1/callback
   ```
   *(If using a custom Supabase domain, use `https://<your-project-ref>.supabase.co/auth/v1/callback`.)*
6. Click **Create** and copy the generated **Client ID** and **Client Secret**.

### Step B — Enable Google Provider in Supabase Dashboard
1. Open your Supabase Dashboard → **Authentication** → **Sign In / Providers** → **Google**.
2. Toggle **Enable Sign in with Google** ON.
3. Paste your **Client ID** and **Client Secret** from Step A.
4. Click **Save**. *(Never put Google Client Secret or `SUPABASE_SERVICE_ROLE_KEY` in frontend `.env` files.)*

### Step C — Verify Redirect URLs in Supabase Dashboard
1. Go to **Authentication** → **URL Configuration**.
2. Confirm **Site URL** is your production URL (e.g. `https://vocabo-by-saiful.vercel.app`).
3. Confirm **Redirect URLs** includes:
   ```text
   https://vocabo-by-saiful.vercel.app/auth/callback
   http://localhost:3000/auth/callback
   ```

Once enabled, regular users clicking **Continue with Google** on Login or Registration will see Google's official account selection popup (`prompt=select_account`), with an automatic redirect fallback if popups are blocked, and a strict 30-day maximum session lifetime enforced identically to email/password accounts.


