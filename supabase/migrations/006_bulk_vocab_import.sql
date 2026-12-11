-- ============================================================================
-- Saiful's Vocab — Resumable Bulk Vocabulary Import Jobs & Item Tracking
-- ============================================================================
-- Safe, additive migration for production Supabase databases.
-- Does NOT alter, overwrite, or weaken any existing curriculum, user progress,
-- or admin_users tables or RLS policies.
-- Run in Supabase Dashboard -> SQL Editor -> New Query.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.bulk_import_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  file_name text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'uploading'
    CHECK (status IN ('uploading', 'running', 'paused', 'completed', 'cancelled', 'failed')),
  total_extracted integer NOT NULL DEFAULT 0 CHECK (total_extracted >= 0),
  existing_duplicates integer NOT NULL DEFAULT 0 CHECK (existing_duplicates >= 0),
  new_to_import integer NOT NULL DEFAULT 0 CHECK (new_to_import >= 0),
  generated_count integer NOT NULL DEFAULT 0 CHECK (generated_count >= 0),
  saved_count integer NOT NULL DEFAULT 0 CHECK (saved_count >= 0),
  failed_count integer NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
  total_batches integer NOT NULL DEFAULT 0 CHECK (total_batches >= 0),
  current_batch integer NOT NULL DEFAULT 0 CHECK (current_batch >= 0),
  lessons_per_part integer NOT NULL DEFAULT 5 CHECK (lessons_per_part >= 1),
  words_per_lesson integer NOT NULL DEFAULT 10 CHECK (words_per_lesson >= 1),
  last_error text,
  active_lock_token text,
  lock_expires_at timestamptz,
  recent_logs jsonb NOT NULL DEFAULT '[]'::jsonb,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.bulk_import_jobs IS
  'Tracks resumable admin bulk vocabulary import jobs (e.g. Oxford 3000 PDF imports).';

CREATE INDEX IF NOT EXISTS idx_bulk_import_jobs_status_updated
  ON public.bulk_import_jobs (status, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.bulk_import_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.bulk_import_jobs(id) ON DELETE CASCADE,
  item_index integer NOT NULL CHECK (item_index >= 0),
  word text NOT NULL,
  part_of_speech text,
  cefr_level text,
  sense_hint text,
  sense_key text NOT NULL,
  batch_number integer,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'duplicate', 'saved', 'failed', 'cancelled')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  saved_lesson_id uuid REFERENCES public.lessons(id) ON DELETE SET NULL,
  saved_word_id uuid REFERENCES public.vocabulary_words(id) ON DELETE SET NULL,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, item_index)
);

COMMENT ON TABLE public.bulk_import_items IS
  'Individual extracted vocabulary senses queued in a bulk import job for idempotent batch processing.';

CREATE INDEX IF NOT EXISTS idx_bulk_import_items_job_status_idx
  ON public.bulk_import_items (job_id, status, item_index);

CREATE INDEX IF NOT EXISTS idx_bulk_import_items_job_sense
  ON public.bulk_import_items (job_id, sense_key);

ALTER TABLE public.bulk_import_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bulk_import_items ENABLE ROW LEVEL SECURITY;

-- Strict Admin-only RLS policies (zero anon or regular learner access)
DROP POLICY IF EXISTS "Admins can select bulk import jobs" ON public.bulk_import_jobs;
CREATE POLICY "Admins can select bulk import jobs"
  ON public.bulk_import_jobs
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Admins can insert bulk import jobs" ON public.bulk_import_jobs;
CREATE POLICY "Admins can insert bulk import jobs"
  ON public.bulk_import_jobs
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can update bulk import jobs" ON public.bulk_import_jobs;
CREATE POLICY "Admins can update bulk import jobs"
  ON public.bulk_import_jobs
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can delete bulk import jobs" ON public.bulk_import_jobs;
CREATE POLICY "Admins can delete bulk import jobs"
  ON public.bulk_import_jobs
  FOR DELETE
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Admins can select bulk import items" ON public.bulk_import_items;
CREATE POLICY "Admins can select bulk import items"
  ON public.bulk_import_items
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Admins can insert bulk import items" ON public.bulk_import_items;
CREATE POLICY "Admins can insert bulk import items"
  ON public.bulk_import_items
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can update bulk import items" ON public.bulk_import_items;
CREATE POLICY "Admins can update bulk import items"
  ON public.bulk_import_items
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can delete bulk import items" ON public.bulk_import_items;
CREATE POLICY "Admins can delete bulk import items"
  ON public.bulk_import_items
  FOR DELETE
  TO authenticated
  USING (public.is_admin());

REVOKE ALL ON public.bulk_import_jobs, public.bulk_import_items FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.bulk_import_jobs, public.bulk_import_items TO authenticated;

-- Reuse public.set_updated_at() trigger helper from 001_vocabo_schema.sql
DROP TRIGGER IF EXISTS trg_bulk_import_jobs_updated_at ON public.bulk_import_jobs;
CREATE TRIGGER trg_bulk_import_jobs_updated_at
  BEFORE UPDATE ON public.bulk_import_jobs
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_bulk_import_items_updated_at ON public.bulk_import_items;
CREATE TRIGGER trg_bulk_import_items_updated_at
  BEFORE UPDATE ON public.bulk_import_items
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

NOTIFY pgrst, 'reload schema';
