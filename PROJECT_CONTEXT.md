# Saiful's Vocab — Complete Project Context & Technical Reference

**Last Updated:** 2026-12-04  
**Documentation Version:** 1.2.0  
**Production URL:** `https://vocabo-by-saiful.vercel.app`  
**Primary Runtime Architecture:** React 19 SPA + Vite 8 + TypeScript + Tailwind CSS 4 + Vercel Serverless / Express API (`api/*` & `server.ts`) + Supabase (PostgreSQL, Auth, RLS) + Google Gemini API (`@google/genai`) + Client PDF Parsing (`pdfjs-dist`)

---

## Table of Contents

- [A. Project Overview](#a-project-overview)
- [B. Complete Technical Architecture](#b-complete-technical-architecture)
- [C. Complete Folder and File Structure](#c-complete-folder-and-file-structure)
- [D. Supabase Database Documentation](#d-supabase-database-documentation)
- [E. Authentication and Security Documentation](#e-authentication-and-security-documentation)
- [F. API Documentation](#f-api-documentation)
- [G. Complete Feature Documentation](#g-complete-feature-documentation)
- [H. AI Integration Documentation](#h-ai-integration-documentation)
- [I. Environment Variables and Deployment](#i-environment-variables-and-deployment)
- [J. Performance and Scalability](#j-performance-and-scalability)
- [K. Development and Maintenance Guide](#k-development-and-maintenance-guide)
- [L. Current Project Status and Development Roadmap](#l-current-project-status-and-development-roadmap)
- [M. Instructions for Future AI Assistants](#m-instructions-for-future-ai-assistants)
- [N. GitHub Repository & Commit Workflow](#n-github-repository--commit-workflow)

---

## A. Project Overview

### 1. Project Identity & Purpose
**Saiful's Vocab** (*"Learn Words. Build Fluency."*) is a bilingual (English–Bangla) English vocabulary and spoken sentence-structure learning platform. It combines structured Oxford 3000–style vocabulary lessons (organized sequentially into Parts and 10-word Lessons with Bangla meanings, contextual stories, Bangla summaries, synonyms/antonyms, and US/UK pronunciation) with an interactive Spoken Sentence Structures curriculum and an AI Practice Studio.

### 2. Core Technologies & Frameworks

| Layer | Technology | Version (`package.json`) | Purpose |
| --- | --- | --- | --- |
| Frontend UI | React + React DOM | `^19.0.1` | Component UI, hooks, lazy views |
| Language | TypeScript | `^7.0.2` | Strict static typing across frontend and API |
| Bundler | Vite (`@vitejs/plugin-react`) | `^8.3.0` / `^6.1.1` | Build tooling, dev middleware, manual chunking |
| Styling | Tailwind CSS (`@tailwindcss/vite`) | `^4.3.3` | Utility-first styling, dark/light theme tokens |
| Icons | `lucide-react` | `^0.546.0` | UI iconography |
| Database & Auth | `@supabase/supabase-js` | `^2.119.2` | PostgreSQL REST API, Supabase Auth (Email + Google OAuth), RLS |
| AI SDK | `@google/genai` | `^2.4.0` | Server-side Gemini API integration |
| Local / Node Server | Express + `tsx` + `dotenv` | `^4.21.2` / `^4.21.0` | Local dev server (`port 3000`) & `/api/*` routing |
| Production Hosting | Vercel | `vercel.json` | Static SPA CDN + Node serverless functions under `api/` |

### 3. Architectural Philosophy & Long-Term Goals
- **Public Showcase + Authenticated Learning Workspace:** The Landing page (`/`) showcases the platform, curriculum structure, and Lesson `1.1` preview to unauthenticated visitors. All interactive learning views, progress tracking, favorites, Practice Studio, and Sentence Structures require an authenticated Supabase session.
- **Role Separation (Learner vs. Admin):** Regular users can register, log in via Email/Password or Google OAuth, and sync private learning progress (`public.user_learning_progress`). Administrators authenticate separately through the Admin Login modal and are verified against `public.admin_users` in PostgreSQL via RLS and server-side Bearer JWT verification.
- **Mobile-First Design:**
  - `viewport-fit=cover` safe-area support (`.pb-safe-nav`).
  - Thumb-friendly 52px mobile bottom navigation bar (`lg:hidden`) + 48px compact mobile header + slide-over navigation drawer (`src/components/Sidebar.tsx`).
  - Minimum 44px–46px touch targets across auth buttons, navigation buttons, and interactive cards, plus `touch-action: manipulation` and `overflow-x: clip` in `src/index.css`.
- **Target Scalability:** Designed to support **3,000+ vocabulary words** (300+ lessons across 60+ parts) and **300+ sentence structures** cleanly via batched 1,000-row Supabase pagination, 5-minute TTL client caching, deferred search (`useDeferredValue`), library pagination (`ITEMS_PER_PAGE = 60`), composite B-Tree + optional `pg_trgm` GIN indexes (`004_performance_indexes.sql`), and sampled AI context pools.

---

## B. Complete Technical Architecture

### 1. System Architecture Diagram

```mermaid
flowchart LR
  User["Learner / Admin Browser<br/>(React 19 + Tailwind 4 SPA)"]
  VercelCDN["Vercel Static Hosting / Vite Dev<br/>(dist/index.html + lazy chunks)"]
  ServerAPI["API Layer<br/>Vercel Serverless (api/*)<br/>or Express (server.ts)"]
  SupabaseAuth["Supabase Auth<br/>(/auth/v1/* + Google OAuth)"]
  SupabaseDB["Supabase PostgreSQL + RLS<br/>(Curriculum + user_learning_progress + admin_users)"]
  Gemini["Google Gemini API<br/>(@google/genai, gemini-4-hydrogen)"]

  User -->|Loads SPA| VercelCDN
  User -->|Direct Reads/Auth & Progress Upserts<br/>VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY| SupabaseAuth
  User -->|RLS-Scoped Queries| SupabaseDB
  User -->|POST / GET with Bearer JWT| ServerAPI
  ServerAPI -->|Verify JWT + get_current_session_age_status + admin_users| SupabaseAuth
  ServerAPI -->|Admin User Management<br/>SUPABASE_SERVICE_ROLE_KEY| SupabaseAuth
  ServerAPI -->|Curriculum / AI Prompts<br/>GEMINI_API_KEY| Gemini
```

### 2. Frontend Architecture
- **Entry Points:**
  - `index.html`: Loads Google Fonts (`DM Sans`, `Plus Jakarta Sans`, `JetBrains Mono`, `Noto Sans Bengali`), OpenGraph metadata, SVG favicon, and `#root`.
  - `src/main.tsx`: Mounts `<App />` using React 19 `createRoot` (without `<StrictMode>`, though auth OTP verification is explicitly idempotent).
  - `src/App.tsx`: Central application shell holding authentication state, route guard enforcement, curriculum/structure/progress state, cloud sync orchestration, toast notifications, confirm dialogs, and lazy-loaded view rendering inside `<Suspense>`.
- **Routing System (`src/App.tsx` + `src/utils/routeGuard.ts`):**
  - Supports both clean path routes (`/login`, `/register`, `/forgot-password`, `/reset-password`, `/auth/callback`, `/dashboard`, `/sentence-structures`, `/practice-studio`, etc.) and hash routes (`#/dashboard`, `#/lesson/1.1`), rewritten to `/index.html` by `vercel.json` (excluding `/api/*`).
  - `parseRouteFromLocation()` inspects OAuth PKCE `?code=`, OTP `?token_hash=&type=signup|recovery`, hash tokens (`#access_token=`, `#type=recovery`), and error parameters before resolving normal page routes.
  - `resolveRouteAccess()` enforces public vs. protected learner vs. admin-only route rules, preventing flash of protected content during `authLoading` and preserving `intendedDestination` in `sessionStorage` (`vocabo_intended_route_v1`) across login/register redirects.
- **State Management & Data Sync:**
  - Curriculum content (Parts, Lessons, Words, Stories, Reviews, Sentence Categories, Structures, Examples, Exercises) is loaded from Supabase with 5-minute TTL `localStorage` caching (`vocabo_supabase_curriculum_cache_v1` and `vocabo_sentence_structures_cache_v1`) and merged/refreshed in the background.
  - Personal learner state (`PersonalProgressStore`, `SentenceStructureProgressStore`, `PracticeStudioProgressStore`) is strictly isolated per `userId` in `localStorage` and synchronized non-destructively to `public.user_learning_progress` in Supabase via `fetchUserCloudProgress` + `upsertUserCloudProgress` (`mergePersonalProgress`, `mergeSentenceProgress`, `mergePracticeStudioProgress`).
  - Logging out or switching accounts flushes pending cloud updates before resetting in-memory progress state.

### 3. Backend / API Architecture
- **Dual-Mode Self-Contained Handlers (NodeNext ESM Safe):** Core business logic lives inside `api/_lib/` with zero imports from `src/` and strict `.js` relative import specifiers so Vercel (`"type": "module"`) compiles and executes `api/**/*.ts` without `ERR_MODULE_NOT_FOUND`. Shared 30-day session constants live cleanly inside `api/_lib/sessionPolicy.ts` for server modules.
- **Production (Vercel):** Lightweight wrappers in `api/**/*.ts` delegate to `runVercelHandler()` in `api/_lib/vercelAdapter.ts` (enforces `256kb` JSON body cap, `Content-Type: application/json; charset=utf-8`, `Cache-Control: no-store, max-age=0`, normalizes `url`/`query`/headers, and catches unhandled exceptions into structured JSON).
- **Local Development (`server.ts`):** Express app listening on `0.0.0.0:3000` mounts all `/api/*` routes directly with an `/api` JSON + `no-store` header guard, enforces `express.json({ limit: '256kb' })`, ensures `/api/*` errors and unknown API paths always return JSON (never HTML), and attaches `vite.middlewares` in dev or serves `dist/` in `NODE_ENV=production`.
- **Standardized Error Envelope & Client Parsing (`src/utils/apiResponse.ts`):** All `/api/*` responses include `success: boolean`; errors return HTTP `400`/`401`/`403`/`404`/`405`/`413`/`429`/`502`/`503`/`504` with a string `error` plus structured `errorDetail: { message, code }`. Frontend services use `parseJsonApiResponse()`, `extractApiErrorMessage()`, and `extractCaughtErrorMessage()` so nested gateway error objects (e.g. `{ error: { code, message } }`) or HTML fallbacks never render `"[object Object]"`, and `401 + expired: true` immediately triggers `SESSION_EXPIRED_EVENT`.

### 4. Configuration Files
- `vite.config.ts`: Enables `@vitejs/plugin-react` and `@tailwindcss/vite`, sets `@` alias to repo root, splits vendor bundles (`vendor-react`, `vendor-supabase`, `vendor-icons`), copies `src/assets` if present on build, and respects `DISABLE_HMR`.
- `tsconfig.json`: `target: ES2022`, `module: ESNext`, `moduleResolution: bundler`, `jsx: react-jsx`, `noEmit: true`.
- `vercel.json`: Sets `"functions": { "api/**/*.ts": { "maxDuration": 60 } }` for Gemini workloads, enforces `Cache-Control: no-store, max-age=0` + `X-Content-Type-Options: nosniff` on `/api/(.*)`, routes `/api/(.*)` -> `/api/$1`, and narrows SPA fallback to `"/((?!api(?:/|$)).*)"` -> `"/index.html"`.

---

## C. Complete Folder and File Structure

Every file and directory verified in the repository:

```text
.
├── .env.example                          # Template for public VITE_* and server-only env vars (no secrets)
├── .gitignore                            # Git ignore rules (.env, dist, node_modules, etc.)
├── PROJECT_CONTEXT.md                    # Complete architecture & AI handoff reference (this file)
├── SUPABASE_SETUP.md                     # Step-by-step Supabase, SMTP, Google OAuth, and migration setup guide
├── bun.lock                              # Lockfile metadata
├── index.html                            # SPA HTML shell, SEO/OG metadata, Google Fonts, root mount
├── metadata.json                         # App name ("Saiful's Vocab"), description, and server Gemini capability
├── package.json                          # Scripts (dev, start, build, preview, clean, lint) and dependencies
├── package-lock.json                     # npm lockfile
├── server.ts                             # Express server (port 3000) mounting /api/* + Vite dev middleware
├── tsconfig.json                         # TypeScript compiler configuration
├── vercel.json                           # Vercel SPA fallback & /api/* routing rules
├── vite.config.ts                        # Vite plugins, manualChunks, DISABLE_HMR handling
│
├── api/                                  # Vercel Serverless entry points + shared backend logic
│   ├── _lib/
│   │   ├── adminUsersManager.ts          # Admin user listing, search/pagination, safe deletion (protects admins)
│   │   ├── bulkImportManager.ts          # Resumable bulk PDF import orchestrator, duplicate safety check, lease locking & idempotent save
│   │   ├── practiceStudioEvaluator.ts    # AI Practice Studio open-ended answer grading handler
│   │   ├── practiceStudioGenerator.ts    # AI Practice Studio adaptive session generator handler
│   │   ├── sentencePracticeEvaluator.ts  # AI Sentence Structure answer grading handler
│   │   ├── serverAuth.ts                 # Bearer JWT verification, admin_users check, Gemini client, rate limiter, structured errors
│   │   ├── sessionPolicy.ts              # Pure server-local 30-day session constants & lifetime evaluator (zero src/ imports)
│   │   ├── sessionValidator.ts           # /api/auth/session 30-day max lifetime validator
│   │   ├── structureGenerator.ts         # Admin AI Sentence Structure lesson generator handler
│   │   ├── vercelAdapter.ts              # 256kb body parser, JSON headers & MinimalRequest/MinimalResponse adapter for Vercel
│   │   ├── vocabGenerator.ts             # Admin AI batch (10-word / variable remainder) & single-word generator handler
│   │   └── vocabIdentity.ts              # Canonical (word, POS, CEFR, sense) normalization & duplicate matcher
│   ├── admin/
│   │   ├── bulk-import/
│   │   │   ├── jobs.ts                   # GET / POST /api/admin/bulk-import/jobs
│   │   │   ├── process-batch.ts          # POST /api/admin/bulk-import/process-batch
│   │   │   └── jobs/
│   │   │       └── [id].ts               # GET / PATCH /api/admin/bulk-import/jobs/:id
│   │   ├── generate-structure.ts         # POST /api/admin/generate-structure
│   │   ├── generate-vocab.ts             # POST /api/admin/generate-vocab
│   │   ├── users.ts                      # GET / DELETE /api/admin/users
│   │   └── users/
│   │       └── [id].ts                   # GET / DELETE /api/admin/users/:id
│   ├── auth/
│   │   └── session.ts                    # GET /api/auth/session
│   ├── practice-studio/
│   │   ├── evaluate.ts                   # POST /api/practice-studio/evaluate
│   │   └── generate.ts                   # POST /api/practice-studio/generate
│   └── sentence-practice/
│       └── evaluate.ts                   # POST /api/sentence-practice/evaluate
│
├── supabase/
│   └── migrations/
│       ├── 001_vocabo_schema.sql         # Core schema: admin_users, parts, lessons, words, stories, reviews + RLS
│       ├── 002_verify_setup.sql          # Read-only verification queries for tables, RLS, FKs, admins
│       ├── 003_sentence_structures_schema.sql # Sentence categories, structures, examples, exercises + RLS
│       ├── 004_performance_indexes.sql   # Composite lookup indexes + safe DO $$ pg_trgm GIN indexes
│       ├── 005_user_progress_sync.sql    # user_learning_progress table + get_current_session_age_status() RPC
│       └── 006_bulk_vocab_import.sql     # Resumable bulk_import_jobs & bulk_import_items tables + Admin RLS
│
└── src/
    ├── App.tsx                           # Central controller: auth, route guard, cloud sync, modals, lazy views
    ├── index.css                         # Tailwind v4 import, theme CSS variables, animations, print CSS
    ├── main.tsx                          # React 19 createRoot mount
    │
    ├── components/
    │   ├── AdminAiVocabGenerator.tsx     # Admin UI for batch/single AI vocab generation & approval save
    │   ├── AdminBulkVocabImport.tsx      # Admin UI for Oxford 3000 PDF extraction & resumable bulk import dashboard
    │   ├── AdminLoginModal.tsx           # Protected modal for Admin authentication via Supabase Auth
    │   ├── AdminSentenceStructuresManager.tsx # Admin CRUD + AI generation for sentence structures & categories
    │   ├── AdminUserManagement.tsx       # Admin UI for searching, paginating, and deleting regular users
    │   ├── BrandLogo.tsx                 # BrandMark & BrandLogo SVG components
    │   ├── ConfirmModal.tsx              # Accessible confirmation dialog modal
    │   ├── LessonCard.tsx                # Lesson summary card with completion status & admin edit/delete
    │   ├── PartCard.tsx                  # Part progress card
    │   ├── Sidebar.tsx                   # Desktop sticky sidebar, mobile 48px header, drawer, 52px bottom nav
    │   ├── StorySection.tsx              # Contextual story, Bangla summary & word review renderer
    │   ├── ToastContainer.tsx            # Global toast stack UI
    │   ├── VocabularyCard.tsx            # Interactive word card (US/UK TTS, copy, favorite, revision status)
    │   └── WordDetailModal.tsx           # Full modal view for cross-library word inspection
    │
    ├── data/
    │   ├── sampleLesson.ts               # Built-in Lesson 1.1 preview data + PASTE_TEMPLATE_EXAMPLE
    │   └── sampleSentenceStructures.ts   # Starter categories & 5 starter sentence structures for seeding/fallback
    │
    ├── lib/
    │   ├── sessionLifetime.ts            # 30-day (720h) session metadata, JWT session_id extraction, expiry event
    │   └── supabaseClient.ts             # Supabase client singleton + Remember Me adaptive storage adapter
    │
    ├── pages/
    │   ├── AddEditLessonView.tsx         # Admin parser-assisted / manual lesson create & edit view
    │   ├── AdminDashboardView.tsx        # Admin portal (Curriculum, Stories, Structures, Users, Migration/Backup)
    │   ├── AuthViews.tsx                 # LoginView, RegisterView, ForgotPasswordView, ResetPasswordView, AuthCallbackView
    │   ├── DailyRevisionView.tsx         # Spaced repetition queue & session tracker (10/20/30 daily targets)
    │   ├── DashboardView.tsx             # Authenticated learner overview, continue learning, quick search & stats
    │   ├── FavoritesView.tsx             # Starred vocabulary & search/audio tools
    │   ├── FlashcardsView.tsx            # Keyboard-enabled flip flashcards + spaced mastery actions
    │   ├── LandingView.tsx               # Public homepage with curriculum overview & interactive Lesson 1.1 preview
    │   ├── LessonDetailView.tsx          # Lesson words grid, StorySection, next/prev lesson navigation, print view
    │   ├── PartsAndLessonsView.tsx       # Parts browser & lesson grid with search/filter
    │   ├── PracticeStudioView.tsx        # Adaptive multi-mode AI & fallback Practice Studio (5/10/15/20 questions)
    │   ├── ProgressTrackerView.tsx       # Streaks, active calendar, quiz/revision/reading analytics
    │   ├── QuizView.tsx                  # 6-mode vocabulary quiz runner & history
    │   ├── ReadingModeView.tsx           # Focused English story + toggleable Bangla summary & word review reader
    │   ├── SentenceStructuresView.tsx    # Sentence Structures explorer, practice exercises, weak filter, favorites
    │   ├── SettingsView.tsx              # Theme, targets, JSON backup/import, Supabase health check, Logout
    │   └── VocabularyLibraryView.tsx     # Global searchable/filterable dictionary across 3,000+ words (60/page)
    │
    ├── services/
    │   ├── aiPracticeService.ts          # Client caller for /api/practice-studio/generate & /evaluate (+ 401 expiry signal)
    │   ├── aiSentenceService.ts          # Client caller for /api/admin/generate-structure & /api/sentence-practice/evaluate
    │   ├── aiVocabService.ts             # Word spec parser + client caller for /api/admin/generate-vocab
    │   ├── bulkImportService.ts          # Client orchestrator for chunked PDF job upload, batch driving & controls
    │   ├── supabaseAuthService.ts        # Auth flows, Google OAuth popup/fallback, cooldowns, Admin Users API client
    │   ├── supabaseProgressService.ts    # fetchUserCloudProgress & upsertUserCloudProgress
    │   ├── supabaseSentenceService.ts    # Batched Supabase CRUD & starter seeding for Sentence Structures
    │   └── supabaseVocabService.ts       # Batched curriculum fetch, Admin auth verification, CRUD & migration
    │
    ├── types/
    │   ├── practiceStudio.ts             # Practice Studio exercise, session, attempt & progress types
    │   ├── sentenceStructures.ts         # Category, structure, example, mistake, exercise & progress types
    │   └── vocab.ts                      # Core AppPage, VocabWord, Lesson, PartRecord, AdminAuthState & API types
    │
    └── utils/
        ├── apiResponse.ts                # Shared JSON/HTML API parser, [object Object]-safe error extractors & 401 expiry signal
        ├── authSystem.regression.ts      # 17-section auth, RBAC, 30-day session, OAuth, API hygiene & NodeNext ESM test suite
        ├── bulkImport.regression.ts      # PDF extraction, sense preservation, duplicate skip & resumable batch import tests
        ├── learnerStudy.regression.ts    # Spaced repetition, flashcards, quiz, reading & TTS tests
        ├── lessonParser.regression.ts    # Lesson text parser & AI word spec parser tests
        ├── lessonParser.ts               # Structured lesson/word/story/review parser
        ├── numbering.ts                  # Part/Lesson grouping, sorting, lesson codes & word ranges
        ├── oxfordPdfExtractor.ts         # Client PDF extraction via pdfjs-dist with multi-column & sense awareness
        ├── performanceMobile.regression.ts # Cache, scaling & mobile touch-target regression tests
        ├── personalProgress.ts           # User-scoped localStorage persistence, merge & 5-min curriculum cache
        ├── practiceStudio.regression.ts  # Practice Studio state, fallback & grading regression tests
        ├── practiceStudioEvaluator.ts    # Local deterministic Practice Studio answer grading helper
        ├── practiceStudioFallback.ts     # Offline/fallback Practice Studio exercise generator
        ├── practiceStudioProgress.ts     # User-scoped Practice Studio stats & non-destructive merge
        ├── routeGuard.ts                 # Route sets (PUBLIC, PROTECTED, ADMIN_ONLY) & intendedDestination persistence
        ├── sentenceEvaluator.ts          # Client-first deterministic + AI fallback sentence grading engine
        ├── sentenceProgress.ts           # User-scoped Sentence Structures mastery, merge & 5-min module cache
        ├── sentenceStructures.regression.ts # Sentence structures evaluation, storage & merge tests
        ├── spacedRepetition.ts           # Review scheduling intervals & study streak calculations
        ├── speech.ts                     # Web Speech API (en-US / en-GB) voice selection & retry helper
        ├── storage.ts                    # Settings, legacy backup export/import validation & local dates
        └── vocabIdentity.ts              # Client-side mirror of canonical sense identity & duplicate matching
```

---

## D. Supabase Database Documentation

### 1. Migration History (Chronological Order)

| Migration File | Purpose | Key Objects Created |
| --- | --- | --- |
| `supabase/migrations/001_vocabo_schema.sql` | Core schema & RBAC foundation | Extensions (`pgcrypto`); tables `admin_users`, `parts`, `lessons`, `vocabulary_words`, `stories`, `story_word_reviews`; functions `is_admin()`, `set_updated_at()`; RLS & GRANT/REVOKE rules |
| `supabase/migrations/002_verify_setup.sql` | Read-only diagnostic audit script | Verification SELECT queries against `pg_class`, `pg_policies`, `information_schema`, `admin_users` |
| `supabase/migrations/003_sentence_structures_schema.sql` | Spoken Sentence Structures module | Tables `sentence_structure_categories`, `sentence_structures`, `sentence_structure_examples`, `sentence_structure_exercises`; indexes; `trg_*_updated_at` triggers; RLS & grants |
| `supabase/migrations/004_performance_indexes.sql` | 3,000+ word / 300+ structure scalability | Composite B-Tree indexes + idempotent `DO $$` `pg_trgm` GIN indexes (`word`, `pattern_title`) |
| `supabase/migrations/005_user_progress_sync.sql` | Cloud learner progress & 30-day session RPC | Table `user_learning_progress` (strict `auth.uid() = user_id` RLS); RPC `get_current_session_age_status()` (`SECURITY DEFINER`) |
| `supabase/migrations/006_bulk_vocab_import.sql` | Resumable Bulk Vocabulary Import | Tables `bulk_import_jobs` & `bulk_import_items` with Admin-only RLS (`public.is_admin()`), status constraints, lease lock fields & triggers |

### 2. Entity Relationship Diagram

```mermaid
erDiagram
  AUTH_USERS["auth.users (Supabase Auth)"] ||--o| ADMIN_USERS["public.admin_users"] : "user_id (CASCADE)"
  AUTH_USERS ||--o| USER_PROGRESS["public.user_learning_progress"] : "user_id (CASCADE)"

  PARTS["public.parts"] ||--o{ LESSONS["public.lessons"] : "part_id (CASCADE)"
  LESSONS ||--o{ VOCAB_WORDS["public.vocabulary_words"] : "lesson_id (CASCADE)"
  LESSONS ||--o| STORIES["public.stories"] : "lesson_id (UNIQUE, CASCADE)"
  LESSONS ||--o| STORY_REVIEWS["public.story_word_reviews"] : "lesson_id (UNIQUE, CASCADE)"

  SENT_CATS["public.sentence_structure_categories"] ||--o{ SENT_STRUCTS["public.sentence_structures"] : "category_id (CASCADE)"
  SENT_STRUCTS ||--o{ SENT_EXAMPLES["public.sentence_structure_examples"] : "structure_id (CASCADE)"
  SENT_STRUCTS ||--o{ SENT_EXERCISES["public.sentence_structure_exercises"] : "structure_id (CASCADE)"
```

### 3. Table-by-Table Reference

#### `public.admin_users` (Migration `001`)
Stores authorized Admin users. Cannot be modified from any browser/client role.
- **Columns:**
  - `user_id` (`uuid`, PK, FK -> `auth.users(id) ON DELETE CASCADE`)
  - `email` (`text`, UNIQUE)
  - `role` (`text`, NOT NULL, DEFAULT `'admin'`, CHECK `role = 'admin'`)
  - `created_at` (`timestamptz`, NOT NULL, DEFAULT `now()`)
- **RLS & Privileges:** `SELECT` allowed `TO authenticated` only when `auth.uid() = user_id`. `REVOKE ALL` from `anon`; `REVOKE INSERT, UPDATE, DELETE` from `authenticated`. Assign admins exclusively via Supabase SQL Editor (`postgres` / `service_role`).

#### `public.parts` (Migration `001`, indexes in `004`)
Curriculum groupings (default 5 lessons / 50 words per part).
- **Columns:** `id` (`uuid` PK), `part_number` (`integer` NOT NULL UNIQUE `>= 1`), `title` (`text` NOT NULL DEFAULT `''`), `description` (`text` NOT NULL DEFAULT `''`), `created_at` (`timestamptz`), `updated_at` (`timestamptz`).
- **Indexes:** `idx_parts_part_number (part_number)`.
- **Trigger:** `trg_parts_updated_at` (`BEFORE UPDATE` -> `public.set_updated_at()`).
- **RLS & Privileges:** `SELECT` (`anon, authenticated`, `USING (true)`); `INSERT`/`UPDATE`/`DELETE` (`authenticated` with `public.is_admin()`).

#### `public.lessons` (Migration `001`, indexes in `004`)
Individual vocabulary lessons belonging to a Part.
- **Columns:** `id` (`uuid` PK), `client_key` (`text` UNIQUE), `part_id` (`uuid` NOT NULL FK -> `public.parts(id) ON DELETE CASCADE`), `part_number` (`integer >= 1`), `lesson_number` (`integer >= 1`), `lesson_code` (`text` NOT NULL), `word_range_start` (`integer` DEFAULT 1), `word_range_end` (`integer` DEFAULT 10), `title` (`text`), `raw_input` (`text`), `is_published` (`boolean` DEFAULT `true`), `created_at`, `updated_at`.
- **Constraints:** `UNIQUE (part_id, lesson_number)`.
- **Indexes:** `idx_lessons_part_lesson (part_number, lesson_number)`, `idx_lessons_part_id (part_id)`, `idx_lessons_lesson_code (lesson_code)`, `idx_lessons_published (is_published)`, `idx_lessons_pub_part_lesson (is_published, part_number, lesson_number)`, `idx_lessons_part_id_lesson_num (part_id, lesson_number)`.
- **RLS & Privileges:** `SELECT` (`anon, authenticated`, `is_published = true OR public.is_admin()`); writes strictly `public.is_admin()`.

#### `public.vocabulary_words` (Migration `001`, indexes in `004`)
Vocabulary entries inside each lesson.
- **Columns:** `id` (`uuid` PK), `lesson_id` (`uuid` NOT NULL FK -> `public.lessons(id) ON DELETE CASCADE`), `word` (`text` NOT NULL), `part_of_speech` (`text`), `cefr_level` (`text`), `bangla_meaning` (`text`), `english_example` (`text`), `bangla_translation` (`text`), `synonyms` (`jsonb` DEFAULT `'[]'`), `antonyms` (`jsonb` DEFAULT `'[]'`), `source_number` (`integer`), `word_order` (`integer >= 1`), `created_at`, `updated_at`.
- **Constraints:** `UNIQUE (lesson_id, word_order)`.
- **Indexes:** `idx_vocab_words_lesson_order (lesson_id, word_order)`, `idx_vocab_words_word_lower (lower(word))`, `idx_vocab_words_cefr_level (cefr_level)`, `idx_vocab_words_part_of_speech (part_of_speech)`, `idx_vocab_words_lower_word (lower(word) text_pattern_ops)`, optional GIN `idx_vocab_words_trgm_word (word gin_trgm_ops)`.
- **RLS & Privileges:** `SELECT` when parent `lessons` row is published or caller is admin; writes strictly `public.is_admin()`.

#### `public.stories` (Migration `001`, indexes in `004`)
1-to-1 contextual English story & Bangla summary per lesson.
- **Columns:** `id` (`uuid` PK), `lesson_id` (`uuid` NOT NULL UNIQUE FK -> `public.lessons(id) ON DELETE CASCADE`), `story_content` (`text`), `bangla_summary` (`text`), `created_at`, `updated_at`.
- **Indexes:** `idx_stories_lesson_id (lesson_id)`.
- **RLS & Privileges:** `SELECT` tied to parent lesson publication/admin; writes strictly `public.is_admin()`.

#### `public.story_word_reviews` (Migration `001`, indexes in `004`)
1-to-1 story usage review per lesson.
- **Columns:** `id` (`uuid` PK), `lesson_id` (`uuid` NOT NULL UNIQUE FK -> `public.lessons(id) ON DELETE CASCADE`), `review_content` (`text`), `review_entries` (`jsonb` DEFAULT `'[]'`), `created_at`, `updated_at`.
- **Indexes:** `idx_story_word_reviews_lesson_id`, `idx_story_reviews_lesson_id`.
- **RLS & Privileges:** `SELECT` tied to parent lesson publication/admin; writes strictly `public.is_admin()`.

#### `public.sentence_structure_categories` (Migration `003`, indexes in `004`)
Organizes spoken sentence structures by communicative function.
- **Columns:** `id` (`uuid` PK), `slug` (`text` NOT NULL UNIQUE), `name` (`text` NOT NULL), `bangla_name` (`text`), `description` (`text`), `display_order` (`integer >= 1`), `is_published` (`boolean` DEFAULT `true`), `created_at`, `updated_at`.
- **Indexes:** `idx_sentence_categories_order (display_order, name)`, `idx_sentence_cats_pub_order (is_published, display_order)`.
- **RLS & Privileges:** `SELECT` when `is_published = true OR public.is_admin()`; writes strictly `public.is_admin()`.

#### `public.sentence_structures` (Migration `003`, indexes in `004`)
Individual spoken grammar/sentence structure lessons.
- **Columns:** `id` (`uuid` PK), `client_key` (`text` UNIQUE), `category_id` (`uuid` NOT NULL FK -> `sentence_structure_categories(id) ON DELETE CASCADE`), `structure_number` (`integer >= 1`), `pattern_title` (`text` NOT NULL), `bangla_meaning` (`text`), `explanation_bangla` (`text`), `formula` (`text`), `usage_note` (`text`), `difficulty` (`text` CHECK `('beginner', 'intermediate', 'advanced')`), `common_mistakes` (`jsonb` DEFAULT `'[]'`), `is_published` (`boolean` DEFAULT `true`), `created_at`, `updated_at`.
- **Indexes:** `idx_sentence_structures_cat_num`, `idx_sentence_structures_difficulty`, `idx_sentence_structures_published`, `idx_sentence_structures_number`, `idx_sentence_structs_pub_num`, `idx_sentence_structs_cat_pub_num`, optional GIN `idx_sentence_structs_trgm_title (pattern_title gin_trgm_ops)`.
- **RLS & Privileges:** `SELECT` when `is_published = true OR public.is_admin()`; writes strictly `public.is_admin()`.

#### `public.sentence_structure_examples` (Migration `003`, indexes in `004`)
5 practical bilingual examples per sentence structure.
- **Columns:** `id` (`uuid` PK), `structure_id` (`uuid` NOT NULL FK -> `sentence_structures(id) ON DELETE CASCADE`), `english_sentence` (`text` NOT NULL), `bangla_translation` (`text`), `example_order` (`integer >= 1`), `created_at`, `updated_at`.
- **Constraints:** `UNIQUE (structure_id, example_order)`.
- **Indexes:** `idx_sentence_examples_structure_order`, `idx_sentence_examples_struct_order`.
- **RLS & Privileges:** `SELECT` tied to parent `sentence_structures` publication/admin; writes strictly `public.is_admin()`.

#### `public.sentence_structure_exercises` (Migration `003`, indexes in `004`)
4 interactive practice tasks per sentence structure.
- **Columns:** `id` (`uuid` PK), `structure_id` (`uuid` NOT NULL FK -> `sentence_structures(id) ON DELETE CASCADE`), `practice_type` (`text` CHECK `('bn-to-en', 'fill-blank', 'sentence-completion', 'make-your-own')`), `prompt_english` (`text`), `prompt_bangla` (`text`), `hint_bangla` (`text`), `expected_answer` (`text`), `accepted_answers` (`jsonb` DEFAULT `'[]'`), `explanation_bangla` (`text`), `exercise_order` (`integer >= 1`), `created_at`, `updated_at`.
- **Constraints:** `UNIQUE (structure_id, exercise_order)`.
- **Indexes:** `idx_sentence_exercises_structure_order`, `idx_sentence_exercises_struct_order`.
- **RLS & Privileges:** `SELECT` tied to parent `sentence_structures` publication/admin; writes strictly `public.is_admin()`.

#### `public.user_learning_progress` (Migration `005`)
Private per-user cloud sync table.
- **Columns:**
  - `user_id` (`uuid` PK, FK -> `auth.users(id) ON DELETE CASCADE`)
  - `vocab_progress` (`jsonb` NOT NULL DEFAULT `'{}'`)
  - `sentence_progress` (`jsonb` NOT NULL DEFAULT `'{}'`)
  - `practice_studio_progress` (`jsonb` NOT NULL DEFAULT `'{}'`)
  - `client_updated_at` (`timestamptz`)
  - `created_at`, `updated_at` (`timestamptz`)
- **RLS & Privileges:** `REVOKE ALL` from `anon`; `SELECT`, `INSERT`, `UPDATE`, `DELETE` granted `TO authenticated` with strict owner-only policies (`USING (auth.uid() = user_id)` and `WITH CHECK (auth.uid() = user_id)`).

### 4. PostgreSQL Functions & Triggers
- `public.is_admin()`: `SECURITY DEFINER`, `STABLE`, `SET search_path = public` — checks `public.admin_users` for `user_id = auth.uid() AND role = 'admin'`.
- `public.set_updated_at()`: Trigger helper setting `NEW.updated_at = now()` on row updates.
- `public.get_current_session_age_status()`: `SECURITY DEFINER`, `STABLE`, `SET search_path = public, auth` — granted exclusively to `authenticated`. Queries `auth.sessions.created_at` using the JWT `session_id` claim (falling back to `auth.users.last_sign_in_at`) and checks `(v_started_at + interval '30 days' > now())`.

---

## E. Authentication and Security Documentation

### 1. Authentication & Session Flow Diagram

```mermaid
sequenceDiagram
  actor User
  participant Browser as React SPA (App.tsx)
  participant AuthSvc as supabaseAuthService / supabaseClient
  participant SupaAuth as Supabase Auth (/auth/v1/*)
  participant API as Server API (/api/*)

  alt Email & Password Login / Register
    User->>AuthSvc: Submit credentials (+ Remember Me flag)
    AuthSvc->>SupaAuth: signInWithPassword() / signUp(emailRedirectTo=/auth/callback)
  else Google OAuth Popup (with Redirect Fallback)
    User->>AuthSvc: Click "Continue with Google"
    AuthSvc->>SupaAuth: signInWithOAuth(prompt=select_account, skipBrowserRedirect=true)
    AuthSvc->>User: Open Google popup window (or full redirect if blocked)
    SupaAuth-->>Browser: Redirect popup to /auth/callback?code=...
    Browser->>AuthSvc: exchangeCodeForSession / postMessage tokens to opener
  end

  AuthSvc->>AuthSvc: recordFreshSessionStart / recordOAuthSessionStart<br/>(vocabo_auth_session_meta_v1)
  Browser->>API: GET /api/auth/session (Bearer JWT)
  API->>SupaAuth: GET /auth/v1/user + RPC get_current_session_age_status()
  alt Session > 30 Days (Regular User)
    API-->>Browser: 401 { expired: true, error: "Your 30-day session has expired. Please log in again." }
    Browser->>AuthSvc: forceExpireRegularSession() -> signOut + clear tokens -> /login
  else Session Valid
    API-->>Browser: 200 { valid: true, expiresAt, remainingMs }
    Browser->>Browser: Restore user progress + navigate to intendedDestination / Dashboard
  end
```

### 2. Implemented Auth Capabilities & Security Guarantees

1. **Email & Password Registration & Login (`src/pages/AuthViews.tsx`, `src/services/supabaseAuthService.ts`):**
   - Validates email format, password complexity (`>= 8` chars, `<= 128`, must include letter + digit), and confirmation match.
   - Prevents duplicate submissions via `submitLockRef` + disabled button states + persistent `sessionStorage` signup cooldown (`vocabo_signup_cooldown_v1`) + bilingual Bangla/English `429` rate-limit handling (`AuthRateLimitError`).
   - Supports Gmail email confirmation links (`emailRedirectTo: <origin>/auth/callback`) with idempotent `verifyOtpCallbackIfPresent` deduplication (`inFlightOtpVerifications` map by `tokenHash`) and manual **Resend Confirmation Email**.
2. **Google OAuth with Account Selection (`signInWithGoogleAccountPopup`):**
   - Uses Supabase `signInWithOAuth({ provider: 'google', options: { queryParams: { prompt: 'select_account' }, redirectTo: '<origin>/auth/callback', skipBrowserRedirect: true } })`.
   - Opens centered Google OAuth popup (`prompt=select_account`), listens via `BroadcastChannel` + `window.postMessage` + `localStorage` fallback + active session polling, and automatically falls back to full-page redirect if popup opening is blocked (`window.open(...) === null`).
   - In `AuthCallbackView`, if a popup cannot auto-close (`window.close()` blocked on mobile browsers), it renders `"Signed In Successfully"` + a `"Continue to Learning Dashboard"` button instead of an endless spinner.
3. **Password Recovery (`/forgot-password`, `/reset-password`):**
   - Sends `resetPasswordForEmail` pointing to `<origin>/reset-password`. Always displays a generic `GENERIC_PASSWORD_RESET_MESSAGE` to prevent user enumeration.
   - On completion (`completePasswordReset`), signs out the recovery session cleanly and navigates to `/login` with a confirmation banner so the user re-authenticates explicitly.
4. **Remember Me (`src/lib/supabaseClient.ts`):**
   - Controlled via `vocabo_auth_remember_me_v1` in `adaptiveSupabaseAuthStorage`.
   - Checked (default): tokens stored in `localStorage` across browser restarts.
   - Unchecked: tokens stored in `sessionStorage` (cleared when browser closes).
   - PKCE `*-code-verifier` keys remain in `localStorage` temporarily so cross-tab/popup callbacks succeed even when Remember Me is unchecked.
   - Passwords are **never** stored in `localStorage`, `sessionStorage`, or cookies.
5. **Strict 30-Day (720-Hour) Maximum Session Lifetime (`src/lib/sessionLifetime.ts`, `api/_lib/serverAuth.ts`, `005_user_progress_sync.sql`):**
   - Applies to all regular users regardless of Remember Me, continuous activity, page reloads, browser restarts, or Supabase JWT `TOKEN_REFRESHED` events.
   - Anchored by `startedAtMs` + JWT `session_id` on the client (`vocabo_auth_session_meta_v1`) and verified server-side against `auth.sessions.created_at` via `get_current_session_age_status()` (falling back to `last_sign_in_at`).
   - Checked on app startup, visibility/focus regain, route changes, 60-second background interval, `/api/auth/session`, and every protected `/api/*` endpoint.
   - Any server `401` containing `{ expired: true }` triggers `SESSION_EXPIRED_EVENT`, forcing client sign-out and redirecting to `/login` with `"Your 30-day session has expired. Please log in again."`.
   - **Existing Admin Exemption:** Verified records in `public.admin_users` remain exempt from regular-user 30-day auto-logout so existing Admin operations are unaffected.
6. **Route Access Control (`src/utils/routeGuard.ts`):**
   - **Public routes:** `landing`, `login`, `register`, `forgot-password`, `reset-password`, `auth-callback`.
   - **Protected learner routes:** `dashboard`, `parts-lessons`, `lesson-detail`, `library`, `sentence-structures`, `practice-studio`, `flashcards`, `quiz`, `revision`, `reading`, `progress`, `favorites`, `settings`.
   - **Admin-only routes:** `admin`, `add-lesson`, `edit-lesson`.
   - Redirects unauthenticated users to `login` while saving `intendedDestination`, and returns authenticated non-admins from admin routes to `dashboard`.
7. **Secrets & RLS Hygiene:**
   - Only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are exposed to the Vite client bundle.
   - `SUPABASE_SERVICE_ROLE_KEY` and `GEMINI_API_KEY` are strictly read on the server inside `api/_lib/`.

### 3. Auth Verification Matrix (Implemented vs. Live Manual Verification)

| Area | Automated / Code Verification | Live Supabase / External Status |
| --- | --- | --- |
| Email/password UI, validation, rate-limit cooldown, password reset & route guards | Verified (`authSystem.regression.ts` sections 1–9, 12, 14–16) | `email: true`, `disable_signup: false`, `mailer_autoconfirm: false` verified live on `/auth/v1/settings` |
| Google OAuth (`prompt=select_account`, popup + redirect fallback, error messages) | Verified with mocked popup/OAuth deps (`authSystem.regression.ts` section 10 & 14) | Live `/auth/v1/settings` returns **`"google": true`**; manual live Google consent & Vercel prod redirect test recommended in browser |
| 30-day session expiry (client clock + server `get_current_session_age_status` + `401` propagation) | Verified (`authSystem.regression.ts` sections 8 & 13) | Requires `005_user_progress_sync.sql` deployed in Supabase SQL Editor and live user >30d or clock-shifted DB check |
| Admin User Management (`GET`/`DELETE /api/admin/users`) | Verified with mocked fetch (`authSystem.regression.ts` sections 4–5) | Live execution requires `SUPABASE_SERVICE_ROLE_KEY` set in Vercel / local `.env` |
| Built-in SMTP email delivery limits | Code handles 429 & cooldown | Configure Custom SMTP (e.g., Resend) in Supabase Dashboard for production email volume |

---

## F. API Documentation

All API endpoints exist under `api/` and are mounted identically in `server.ts`. Maximum request JSON body size is `256kb`. Success payloads include `success: true`; error payloads include `success: false`, a human-readable string `error`, and `errorDetail: { message, code }`.

| Method | Endpoint | Auth / Authz | Rate Limit | Request Body / Query | Response (`200`) & Key Errors | Frontend Caller |
| --- | --- | --- | --- | --- | --- | --- |
| `GET` | `/api/auth/session` | Bearer JWT (`verifyAuthenticatedUserFromBearerToken`) | — | Header: `Authorization: Bearer <jwt>` | `{ valid, expired, userId, sessionStartedAt, sessionExpiresAt, remainingMs, maxSessionDays: 30 }` / `401` (`expired: true` if >30d), `405`, `503` | `validateActiveSessionLifetime` (`src/services/supabaseAuthService.ts`) |
| `GET` | `/api/admin/users` | Admin Bearer JWT + `public.admin_users` (`verifyAdminFromBearerToken`) | 60 req / 60s per `${userId}:${ip}` | Query: `search`, `page` (default `1`), `perPage` (max `100`) | `{ users: SanitizedAdminUser[], total, page, perPage, totalPages, adminCount, verifiedCount }` / `401`, `403`, `429`, `502`, `503` | `fetchManagedUsers` (`src/services/supabaseAuthService.ts` -> `AdminUserManagement.tsx`) |
| `DELETE` | `/api/admin/users` & `/api/admin/users/[id]` | Admin Bearer JWT + `public.admin_users` | 60 req / 60s per `${userId}:${ip}` | Path param `[id]` or body `{ userId }` (valid UUID). Self-deletion & deleting any `admin_users` member blocked (`403`) | `{ deletedUserId, sharedContentPreserved: true, message }` / `400`, `401`, `403`, `404`, `429`, `502`, `503` | `deleteManagedUserAccount` (`src/services/supabaseAuthService.ts` -> `AdminUserManagement.tsx`) |
| `POST` | `/api/admin/generate-vocab` | Admin Bearer JWT + `public.admin_users` | Gemini quota / server timeouts | `{ mode: 'batch' \| 'single', words: Array<string \| WordInputSpec> }` (`10` distinct English words for `batch`, `1` for `single`) | `{ model, entries, story?, banglaSummary?, storyWordReview? }` / `400`, `401`, `403`, `405`, `502`, `503`, `504` | `generateBatchVocabularyNotes`, `regenerateSingleVocabularyNote` (`src/services/aiVocabService.ts`) |
| `GET` / `POST` | `/api/admin/bulk-import/jobs` | Admin Bearer JWT + `public.admin_users` | Server timeouts | `POST` actions: `create`, chunked `append-items` (<=500 items), `finalize-upload` | `{ schemaReady, jobs, activeJob, recentFailedItems, verifiedLibrary }` / `400`, `401`, `403`, `409` | `fetchBulkImportJobs`, `createAndUploadBulkImportJob` (`src/services/bulkImportService.ts`) |
| `GET` / `PATCH` | `/api/admin/bulk-import/jobs/[id]` | Admin Bearer JWT + `public.admin_users` | — | `PATCH` body: `{ action: 'pause' \| 'resume' \| 'retry_failed' \| 'cancel' }` | `{ job, recentFailedItems, verifiedLibrary }` / `400`, `401`, `403`, `404`, `409` | `fetchBulkImportJobSnapshot`, `controlBulkImportJob` (`src/services/bulkImportService.ts`) |
| `POST` | `/api/admin/bulk-import/process-batch` | Admin Bearer JWT + `public.admin_users` | Lease lock + Gemini 429 cooldown | `{ jobId, workerToken? }` (claims up to `words_per_lesson` = `10` pending items, deduplicates, generates & saves lesson/words/story/review) | `{ done, stopped, busy, rateLimited, retryAfterSeconds, batchSummary, job, recentFailedItems, verifiedLibrary }` | `processNextBulkImportBatch` (`src/services/bulkImportService.ts`) |
| `POST` | `/api/admin/generate-structure` | Admin Bearer JWT + `public.admin_users` | Server timeouts | `{ pattern: string (2–160 chars), categories?: CategoryHint[] }` | `{ model, structure: AiGeneratedStructurePayload }` / `400`, `401`, `403`, `405`, `502`, `503`, `504` | `generateSentenceStructureWithAi` (`src/services/aiSentenceService.ts`) |
| `POST` | `/api/practice-studio/generate` | Authenticated User Bearer JWT + 30-day check | 12 req / 60s per `${userId}:${ip}` | `{ category, questionCount: 5\|10\|15\|20, difficulty, words, structures }` | `{ model, primaryQuestions, adaptiveReserve }` / `400`, `401` (`expired?`), `405`, `429`, `502`, `503`, `504` | `generatePracticeSessionWithAi` (`src/services/aiPracticeService.ts`) |
| `POST` | `/api/practice-studio/evaluate` | Authenticated User Bearer JWT + 30-day check | 40 req / 60s per `${userId}:${ip}` | `{ domain, exerciseType, sourceLabel, promptTitle, promptEnglish, promptBangla, expectedAnswer, acceptedAnswers, explanationBangla, userAnswer }` | `{ model, isCorrect, feedbackBangla, explanationBangla, correctedExample? }` / `400`, `401` (`expired?`), `405`, `429`, `502`, `503`, `504` | `evaluatePracticeAnswerWithAi` (`src/services/aiPracticeService.ts`) |
| `POST` | `/api/sentence-practice/evaluate` | Authenticated User Bearer JWT + 30-day check | 30 req / 60s per `${userId}:${ip}` | `{ practiceType, structureTitle, formula, banglaMeaning, promptEnglish, promptBangla, expectedAnswer, acceptedAnswers, userAnswer }` | `{ model, isCorrect, feedbackBangla, explanationBangla, correctedExample? }` / `400`, `401` (`expired?`), `405`, `429`, `502`, `503`, `504` | `evaluateSentenceAnswerWithAi` (`src/services/aiSentenceService.ts`) |

---

## G. Complete Feature Documentation

### 1. Vocabulary Learning
- **Parts & Lessons (`PartsAndLessonsView.tsx`, `PartCard.tsx`, `LessonCard.tsx`, `numbering.ts`):** Lessons grouped sequentially into Parts (`lessonsPerPart = 5` default, `10` words/lesson), sorted numerically (`1.1`, `1.2`, ...). Backed by `parts` and `lessons`.
- **Vocabulary Words & Cards (`LessonDetailView.tsx`, `VocabularyCard.tsx`, `VocabularyLibraryView.tsx`, `WordDetailModal.tsx`):** Displays word, part of speech, CEFR level, Bangla meaning, English example, Bangla translation, synonyms/antonyms with meanings, favorite star, and revision status (`new`, `known`, `difficult`).
- **Pronunciation (`src/utils/speech.ts`):** Browser Web Speech API (`speechSynthesis`) with explicit American (`en-US`) and British (`en-GB`) accent voice matching, strict fallback selection, and autoplay error surfacing.
- **Contextual Stories, Bangla Summaries & Word Reviews (`StorySection.tsx`, `ReadingModeView.tsx`, `lessonParser.ts`):** Each lesson includes an English story weaving all 10 words, a `বাংলা সারাংশ` (Bangla summary), and structured Story Word Review usage notes. Stored in `stories` and `story_word_reviews`.
- **Flashcards (`FlashcardsView.tsx`):** Keyboard-accessible flip deck scoped by Part/Lesson/Status with direct `Known` / `Difficult` spaced repetition grading.
- **Quiz (`QuizView.tsx`):** 6 quiz modes (`en-to-bn`, `bn-to-en`, `fill-blank`, `synonym`, `antonym`, `mixed`), instant feedback, and score history saved per user (`quizHistory`).
- **Daily Revision (`DailyRevisionView.tsx`, `spacedRepetition.ts`):** Schedules due/difficult words using `easeIntervalDays` & `nextReviewAt` with configurable `10 / 20 / 30` daily targets.
- **Progress Tracker & Favorites (`ProgressTrackerView.tsx`, `FavoritesView.tsx`, `DashboardView.tsx`):** Tracks daily active streaks, accuracy, completed lessons/stories, and starred words inside user-scoped `personalProgress.ts` synced to `public.user_learning_progress`.

### 2. Spoken Sentence Structures & Practice Studio
- **Categories & Structures (`SentenceStructuresView.tsx`, `supabaseSentenceService.ts`):** Organizes structures across 14 default functional categories (`Basic Sentence Patterns`, `Conditional Sentences`, etc.), searchable by English title, Bangla meaning, formula, difficulty (`beginner` / `intermediate` / `advanced`), favorites, and weak items.
- **Examples, Common Mistakes & 4-Type Exercises:** Displays 5 bilingual examples (`sentence_structure_examples`), common Bangla-speaker mistakes (`common_mistakes` JSONB), and interactive exercises (`bn-to-en`, `fill-blank`, `sentence-completion`, `make-your-own`) in `sentence_structure_exercises`.
- **Answer Evaluation (`sentenceEvaluator.ts` + `aiSentenceService.ts`):** Uses fast deterministic matching first (`acceptedAnswers` / normalized text), and escalates non-exact free-form answers to `/api/sentence-practice/evaluate` (or deterministic rubric fallback if AI/network is unavailable).
- **AI Practice Studio (`PracticeStudioView.tsx`, `aiPracticeService.ts`, `practiceStudioProgress.ts`, `practiceStudioFallback.ts`):** Adaptive multi-domain sessions (`vocabulary`, `sentence-structures`, or `mixed`; `5`, `10`, `15`, or `20` questions; `easy` / `medium` / `hard` starting difficulty) with adaptive difficulty adjustment from `adaptiveReserve`, TTS audio prompts, retries for missed items, and cloud-synced stats (`user_learning_progress.practice_studio_progress`).

### 3. Admin Dashboard (`AdminDashboardView.tsx`)
- **Admin Authentication (`AdminLoginModal.tsx`, `verifyAdminSession`):** Separate Admin sign-in verified via `public.admin_users`.
- **Curriculum, Stories & Lesson Authoring (`AddEditLessonView.tsx`, `AdminDashboardView.tsx`):** Create, edit, reorder, publish/unpublish, and delete Parts, Lessons, Vocabulary Words, Stories, Summaries, and Reviews directly in Supabase.
- **AI Vocabulary Generator (`AdminAiVocabGenerator.tsx`, `/api/admin/generate-vocab`):** Parses messy word lists with optional POS/CEFR tags (`parseWordListInput`), generates 10 complete entries + story + Bangla summary + word review, allows per-word regeneration, and saves directly to an existing or newly created Part/Lesson (`saveApprovedAiWordsToSupabase`).
- **Bulk PDF Vocabulary Import (`AdminBulkVocabImport.tsx`, `oxfordPdfExtractor.ts`, `/api/admin/bulk-import/*`):** Extracts multi-column Oxford 3000 PDFs (`pdfjs-dist`), preserves distinct POS/CEFR/numbered senses, skips existing Supabase words without overwriting, and generates/saves remaining words in resumable 10-word lessons with live Pause, Resume, Retry Failed, Cancel, and browser-refresh recovery.
- **Sentence Structures Manager (`AdminSentenceStructuresManager.tsx`, `/api/admin/generate-structure`):** Full CRUD for categories/structures plus single-prompt AI generation of complete structures, 5 examples, mistakes, and 4 exercises.
- **User Management (`AdminUserManagement.tsx`, `/api/admin/users`):** Searchable, paginated directory of registered Supabase Auth users showing verification status, created/last-sign-in timestamps, admin badges, and safe hard-deletion of regular accounts (blocks deleting self or any `admin_users` account; preserves all curriculum data).
- **Backup & Local-to-Cloud Migration:** Export/import full JSON backups (`storage.ts`) and migrate legacy local lessons safely to Supabase (`migrateLocalLessonsToSupabase`).

---

## H. AI Integration Documentation

- **SDK & Model:** Uses `@google/genai` (`GoogleGenAI`) exclusively on the server (`api/_lib/serverAuth.ts`) with `GEMINI_MODEL = 'gemini-4-hydrogen'` and `GEMINI_API_KEY` (never shipped to client code).
- **Structured Outputs:** All 4 AI workflows (`vocabGenerator`, `structureGenerator`, `practiceStudioGenerator`, `practiceStudioEvaluator`, plus `sentencePracticeEvaluator`) specify `responseMimeType: 'application/json'` with strict `Type.OBJECT` / `Type.ARRAY` `responseSchema` definitions and `ThinkingLevel.LOW`.
- **Reliability Safeguards (`callGeminiWithTimeoutAndRetry`):**
  - Per-operation timeouts: `18s` (sentence eval), `20s` (practice studio eval), `30s` (single vocab regen), `55s` (practice studio generate), `60s` (structure generate & batch vocab generate), paired with client `AbortController` timeouts (`22s`–`65s`).
  - Automatic transient retry (`maxRetries: 1` with `500ms * (attempt + 1)` backoff) on `429`, `408`, `502`, `503`, `504`, timeouts, and empty non-blocked responses; fails fast on `400`/`401`/`403`/`404` or invalid API key.
  - Strict post-parse JSON validation & normalization before returning responses to the browser.
  - Client rate limiters (`SlidingWindowRateLimiter`): `12/min` on practice generation, `30/min` on sentence practice eval, `40/min` on practice studio eval, `60/min` on admin user management.

---

## I. Environment Variables and Deployment

### 1. Environment Variables Reference

| Variable | Purpose | Scope | Where Configured | Required? |
| --- | --- | --- | --- | --- |
| `VITE_SUPABASE_URL` | Public Supabase project URL (`https://<ref>.supabase.co`) | Public (Client bundle + server fallback) | `.env`, Vercel Env Vars | **Yes** |
| `VITE_SUPABASE_ANON_KEY` | Public Supabase anon/publishable key (RLS-enforced) | Public (Client bundle + server fallback) | `.env`, Vercel Env Vars | **Yes** |
| `SUPABASE_URL` | Server-side Supabase project URL | Server-only | Vercel Env Vars / server `.env` | Recommended (falls back to `VITE_SUPABASE_URL`) |
| `SUPABASE_ANON_KEY` | Server-side Supabase anon key for JWT verification | Server-only | Vercel Env Vars / server `.env` | Recommended (falls back to `VITE_SUPABASE_ANON_KEY`) |
| `SUPABASE_SERVICE_ROLE_KEY` | Admin user list/delete via Supabase Auth Admin API (`/auth/v1/admin/users`) | **Server-only (NEVER prefix `VITE_`)** | Vercel Env Vars / server `.env` | **Yes** for Admin User Management |
| `GEMINI_API_KEY` | Google Gemini API key for `@google/genai` | **Server-only** | Vercel Env Vars / AI Studio Secrets / `.env` | **Yes** for AI generation & AI grading |
| `PORT` | Local Express server listen port (default `3000`) | Server-only | Local `.env` / runtime | Optional |
| `APP_URL` | Hosted application URL reference | Runtime metadata | `.env.example` / Cloud Run | Optional |
| `DISABLE_HMR` | Set `'true'` in AI Studio to disable Vite HMR file watching | Dev server only | AI Studio runtime | Optional |

### 2. Deployment & Configuration Checklists
- **Vercel & GitHub Auto-Deploy:** Pushing to the connected GitHub branch triggers `npm run build` (`vite build`), outputs `dist/`, deploys `api/**/*.ts` as Vercel Serverless Functions, and applies `vercel.json` rewrites.
- **Supabase Auth URL Configuration (Dashboard -> Authentication -> URL Configuration):**
  - **Site URL:** `https://vocabo-by-saiful.vercel.app`
  - **Redirect URLs:**
    - `https://vocabo-by-saiful.vercel.app/auth/callback`
    - `https://vocabo-by-saiful.vercel.app/reset-password`
    - `https://vocabo-by-saiful.vercel.app/**`
    - `http://localhost:3000/auth/callback`
    - `http://localhost:3000/reset-password`
- **Google Cloud OAuth Setup:**
  - **Authorized JavaScript origins:** `https://vocabo-by-saiful.vercel.app`, `http://localhost:3000`
  - **Authorized redirect URI (goes to Supabase, NOT Vercel):** `https://fshucvoqdsnynogytaqy.supabase.co/auth/v1/callback`
  - **Supabase Provider Status:** Verified live via `/auth/v1/settings` that `"google": true` and `"email": true`.
- **Database Migrations:** Execute `001` -> `002` (verify) -> `003` -> `004` -> `005` sequentially in Supabase SQL Editor. All migrations are written idempotently (`IF NOT EXISTS`, `CREATE OR REPLACE`).

---

## J. Performance and Scalability

- **Route-Level Code Splitting (`src/App.tsx`):** Every heavy view (`DashboardView`, `VocabularyLibraryView`, `SentenceStructuresView`, `PracticeStudioView`, `AdminDashboardView`, `AuthViews`, etc.) is loaded via `React.lazy` + `<Suspense fallback={<PageSkeleton />}>`.
- **Vendor Chunking (`vite.config.ts`):** Splits `vendor-react`, `vendor-supabase`, and `vendor-icons` so browser caches persist across app code releases.
- **5-Minute TTL Client Caching + Invalidation:** Curriculum (`personalProgress.ts`) and Sentence Structures (`sentenceProgress.ts`) load instantly from `localStorage` if `< 5 minutes` old (`DEFAULT_CURRICULUM_CACHE_TTL_MS`, `DEFAULT_SENTENCE_CACHE_TTL_MS`), refresh silently in the background, and invalidate immediately on Admin mutations.
- **Batched Supabase Pagination (`fetchAllRowsPaged`):** Curriculum and Sentence Structures services query Supabase in deterministic 1,000-row `.range()` pages, preventing Supabase's default 1,000-row cap from truncating data at 3,000+ words or 300+ structures.
- **UI Pagination & Deferred Filtering:**
  - `VocabularyLibraryView.tsx` paginates at `ITEMS_PER_PAGE = 60` using `useDeferredValue` on search queries.
  - `SentenceStructuresView.tsx` and `AdminDashboardView.tsx` progressively slice rendered lists and use `useMemo` lookups.
  - `AdminUserManagement.tsx` paginates user lists server-side and client-side (`max 100 perPage`).
- **Database Indexes (`004_performance_indexes.sql`):** Composite indexes on `(is_published, part_number, lesson_number)`, `(lesson_id, word_order)`, `(category_id, is_published, structure_number)`, `lower(word) text_pattern_ops`, plus privilege-safe `pg_trgm` GIN indexes for fast substring `ILIKE` search.
- **AI Payload Capping:** `aiPracticeService.ts` samples at most `45` words and `24` structures (prioritizing weak items) before calling `/api/practice-studio/generate` to stay well inside the `256kb` payload cap and fast Gemini latency targets.

---

## K. Development and Maintenance Guide

### 1. Verified Package Scripts (`package.json`)

```bash
npm install          # Install dependencies
npm run dev          # Start Express + Vite dev server on http://0.0.0.0:3000 (tsx server.ts)
npm run lint         # Run TypeScript type check (tsc --noEmit)
npm run build        # Build production Vite bundle into dist/
npm run start        # Run production Express server (node server.ts)
npm run preview      # Vite static preview
npm run clean        # Remove dist/ and server.js
```

### 2. Running Automated Regression Test Suites
All 7 standalone TypeScript regression suites execute via `tsx`:

```bash
npx tsx src/utils/authSystem.regression.ts
npx tsx src/utils/bulkImport.regression.ts
npx tsx src/utils/learnerStudy.regression.ts
npx tsx src/utils/lessonParser.regression.ts
npx tsx src/utils/performanceMobile.regression.ts
npx tsx src/utils/practiceStudio.regression.ts
npx tsx src/utils/sentenceStructures.regression.ts
```

### 3. Safe Maintenance Procedures
- **Adding a Database Migration:** Create a sequentially numbered SQL file (`supabase/migrations/006_<name>.sql`) using `IF NOT EXISTS` / additive statements only. Never drop tables, truncate curriculum rows, or weaken existing RLS policies. Finish with `NOTIFY pgrst, 'reload schema';`.
- **Modifying RLS Policies:** Always preserve `public.is_admin()` checks for curriculum write policies, `auth.uid() = user_id` for `user_learning_progress`, and zero client write policies on `public.admin_users`. Verify immediately using `supabase/migrations/002_verify_setup.sql`.
- **Adding API Endpoints:** Place shared handler logic in `api/_lib/`, wrap it cleanly in `api/<route>.ts` via `runVercelHandler()`, register the identical Express route in `server.ts`, enforce `verifyAuthenticatedUserFromBearerToken` or `verifyAdminFromBearerToken`, and add a `SlidingWindowRateLimiter`.
- **Debugging Common Issues:**
  - *API returns HTML instead of JSON:* Ensure requests hit port `3000` running `server.ts` locally, or verify `vercel.json` excludes `/api/(.*)` before the `/index.html` SPA rewrite.
  - *"Too many signup attempts":* Check client cooldown (`vocabo_signup_cooldown_v1`) and configure Custom SMTP in Supabase Dashboard -> Authentication -> SMTP Settings so the built-in ~2–3 emails/hour limit does not trigger.
  - *Admin User Management `503`:* Confirm `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_URL` are set in server environment variables (never `VITE_*`).

---

## L. Current Project Status and Development Roadmap

### Verification Legend
- **Automated Verification:** Verified via `npx tsc --noEmit`, `vite build`, bundle secret scan, and `npx tsx` regression suites (uses mocked browser storage, SSR rendering, and mocked `fetch` / auth dependencies where live external accounts are absent).
- **Local Runtime Verification:** Verified via HTTP `curl` requests against `http://localhost:3000` (`server.ts`) and live public check on Supabase `/auth/v1/settings`.
- **Production Manual Verification:** Requires live browser testing on `https://vocabo-by-saiful.vercel.app` with real Gmail, Google OAuth, and Vercel production secrets.

### Status Matrix

| Capability | Status | Verification Scope |
| --- | --- | --- |
| Core Vocabulary Curriculum, Story Reading, Flashcards, Quiz, Daily Revision, TTS | **COMPLETE** | Automated (`learnerStudy.regression.ts`, `lessonParser.regression.ts`, `performanceMobile.regression.ts`) |
| Spoken Sentence Structures + AI Practice Studio + Fallback Evaluators | **COMPLETE** | Automated (`sentenceStructures.regression.ts`, `practiceStudio.regression.ts`) |
| Email/Password Auth, Remember Me, Forgot/Reset Password, Mandatory Route Guards | **COMPLETE (Code & Automated Tests)** | Automated (`authSystem.regression.ts`) + Local HTTP `200`/`401` checks; real Gmail inbox delivery requires live manual test |
| Google Sign-In UI + Popup (`prompt=select_account`) + Redirect Fallback | **IMPLEMENTED & TESTED LOCALLY** | Automated (`authSystem.regression.ts` sections 10 & 14) + live `/auth/v1/settings` confirms `"google": true`; live browser Google Consent popup test on Vercel recommended |
| Strict 30-Day Session Expiry (Client + Server RPC + `401` Auto-Logout) | **COMPLETE (Code & Automated Tests)** | Automated (`authSystem.regression.ts` sections 8 & 13); live remote verification depends on `005_user_progress_sync.sql` applied in Supabase |
| Admin Dashboard, AI Vocab/Structure Generators, User Management | **COMPLETE (Code & Automated Tests)** | Automated (`authSystem.regression.ts` sections 4–5); live execution requires `GEMINI_API_KEY` + `SUPABASE_SERVICE_ROLE_KEY` in Vercel |
| Local Express HTTP Routes & Unauthenticated API Auth Gates | **COMPLETE & VERIFIED** | Live `curl` against `http://localhost:3000` returned `200` on all public/SPA pages and `401` JSON on all 7 `/api/*` endpoints |

### Recommended Operational & Future Roadmap
1. **Production Verification:** Run one end-to-end manual pass on `https://vocabo-by-saiful.vercel.app` covering Google popup sign-in, Gmail confirmation, password reset, Admin User Management list/delete, and Practice Studio AI calls with production Vercel env vars active.
2. **Custom SMTP Provisioning:** Connect Resend/Postmark/SendGrid in Supabase Auth SMTP Settings for reliable production signup & password reset volume.
3. **Future Enhancements:** Audio story narration / shadowing mode, printable PDF vocabulary sheets, and optional spaced-repetition notification reminders.

---

## M. Instructions for Future AI Assistants

When working on this repository in future sessions, follow these mandatory rules:

1. Read `PROJECT_CONTEXT.md` before making any project changes.
2. Inspect the actual source code before assuming anything about the architecture.
3. Treat the current repository as the source of truth when documentation and implementation differ.
4. Update `PROJECT_CONTEXT.md` whenever architecture, database schema, APIs, authentication, environment variables, or major features change.
5. Never invent database tables, columns, API endpoints, or environment variables.
6. Never expose secrets or credentials.
7. Never delete or overwrite existing learning data without explicit approval.
8. Preserve existing working features.
9. Follow mobile-first design principles.
10. Maintain compatibility with 3,000+ vocabulary words and 300+ sentence structures.
11. Prefer minimal, targeted changes over unnecessary rewrites.
12. Run relevant tests, TypeScript checks, and production builds after changes.
13. Clearly report completed work, test results, and remaining issues.

---

## N. GitHub Repository & Commit Workflow

> **Important Environment Verification:** Checking `git status` in the AI Studio workspace (`/app/applet`) returns `fatal: not a git repository (or any of the parent directories): .git`. Because the runtime container does not contain `.git` metadata or GitHub push credentials, `PROJECT_CONTEXT.md` was created cleanly at the repository root (`/PROJECT_CONTEXT.md`), **not automatically committed or pushed to GitHub**.

To commit and push this documentation into your existing GitHub repository:
1. Export/sync the updated project from AI Studio (or copy `PROJECT_CONTEXT.md` into your local clone root).
2. Run:

```bash
git add PROJECT_CONTEXT.md
git commit -m "docs: add complete project architecture and AI development context"
git push origin main
```

*(Replace `main` with your deployment branch if different.)*
