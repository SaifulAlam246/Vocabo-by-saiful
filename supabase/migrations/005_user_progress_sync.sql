-- ============================================================================
-- Saiful's Vocab — Additive Per-User Cloud Progress Sync & 30-Day Session Check
-- ============================================================================
-- Safe, non-destructive migration for existing production Supabase databases.
-- Does NOT modify or drop any existing tables, rows, or RLS policies.
-- Run in Supabase Dashboard -> SQL Editor -> New Query.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.user_learning_progress (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  vocab_progress jsonb NOT NULL DEFAULT '{}'::jsonb,
  sentence_progress jsonb NOT NULL DEFAULT '{}'::jsonb,
  practice_studio_progress jsonb NOT NULL DEFAULT '{}'::jsonb,
  client_updated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.user_learning_progress IS
  'Private per-user learning progress, favorites, settings, quiz/revision/reading history, sentence structure progress, and AI Practice Studio stats.';

ALTER TABLE public.user_learning_progress ENABLE ROW LEVEL SECURITY;

-- Strict owner-only RLS policies: each authenticated user can ONLY read/write their own row.
DROP POLICY IF EXISTS "Users can view own learning progress" ON public.user_learning_progress;
CREATE POLICY "Users can view own learning progress"
  ON public.user_learning_progress
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own learning progress" ON public.user_learning_progress;
CREATE POLICY "Users can insert own learning progress"
  ON public.user_learning_progress
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own learning progress" ON public.user_learning_progress;
CREATE POLICY "Users can update own learning progress"
  ON public.user_learning_progress
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own learning progress" ON public.user_learning_progress;
CREATE POLICY "Users can delete own learning progress"
  ON public.user_learning_progress
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

REVOKE ALL ON public.user_learning_progress FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_learning_progress TO authenticated;

-- Reuse existing public.set_updated_at() trigger function from 001_vocabo_schema.sql
DROP TRIGGER IF EXISTS trg_user_learning_progress_updated_at ON public.user_learning_progress;
CREATE TRIGGER trg_user_learning_progress_updated_at
  BEFORE UPDATE ON public.user_learning_progress
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- Server-Side 30-Day Maximum Session Duration Helper (per auth.sessions row)
-- ----------------------------------------------------------------------------
-- Checks the exact creation timestamp of the caller's active auth.sessions row
-- (via session_id claim in auth.jwt()), falling back to auth.users.last_sign_in_at.
-- Refreshing access tokens does NOT reset auth.sessions.created_at.
CREATE OR REPLACE FUNCTION public.get_current_session_age_status()
RETURNS TABLE (
  is_valid boolean,
  session_started_at timestamptz,
  expires_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_session_id_text text := nullif(auth.jwt() ->> 'session_id', '');
  v_session_id uuid;
  v_started_at timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RETURN QUERY SELECT false, NULL::timestamptz, NULL::timestamptz;
    RETURN;
  END IF;

  IF v_session_id_text IS NOT NULL THEN
    BEGIN
      v_session_id := v_session_id_text::uuid;
      SELECT s.created_at
      INTO v_started_at
      FROM auth.sessions s
      WHERE s.id = v_session_id
        AND s.user_id = v_uid
      LIMIT 1;
    EXCEPTION WHEN OTHERS THEN
      v_started_at := NULL;
    END;
  END IF;

  IF v_started_at IS NULL THEN
    BEGIN
      SELECT u.last_sign_in_at
      INTO v_started_at
      FROM auth.users u
      WHERE u.id = v_uid
      LIMIT 1;
    EXCEPTION WHEN OTHERS THEN
      v_started_at := NULL;
    END;
  END IF;

  IF v_started_at IS NULL THEN
    RETURN QUERY SELECT true, NULL::timestamptz, NULL::timestamptz;
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    (v_started_at + interval '30 days' > now()),
    v_started_at,
    (v_started_at + interval '30 days');
END;
$$;

REVOKE ALL ON FUNCTION public.get_current_session_age_status() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_current_session_age_status() TO authenticated;

-- Ensure PostgREST schema cache refreshes immediately
NOTIFY pgrst, 'reload schema';
