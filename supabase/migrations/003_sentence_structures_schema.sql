-- ============================================================================
-- Saiful's Vocab — Phase 3: Sentence Structures Schema & Row Level Security
-- ============================================================================
-- Additive, non-destructive migration. Safe to run in Supabase SQL Editor.
-- Requires 001_vocabo_schema.sql (uses public.is_admin() and public.set_updated_at()).
-- Preserves all existing vocabulary, parts, lessons, stories, and admin tables.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Sentence Structure Categories
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sentence_structure_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  bangla_name text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  display_order integer NOT NULL DEFAULT 1 CHECK (display_order >= 1),
  is_published boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sentence_categories_order
  ON public.sentence_structure_categories (display_order, name);

DROP TRIGGER IF EXISTS trg_sentence_categories_updated_at ON public.sentence_structure_categories;
CREATE TRIGGER trg_sentence_categories_updated_at
  BEFORE UPDATE ON public.sentence_structure_categories
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 2. Sentence Structures
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sentence_structures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_key text UNIQUE,
  category_id uuid NOT NULL REFERENCES public.sentence_structure_categories(id) ON DELETE CASCADE,
  structure_number integer NOT NULL DEFAULT 1 CHECK (structure_number >= 1),
  pattern_title text NOT NULL,
  bangla_meaning text NOT NULL DEFAULT '',
  explanation_bangla text NOT NULL DEFAULT '',
  formula text NOT NULL DEFAULT '',
  usage_note text NOT NULL DEFAULT '',
  difficulty text NOT NULL DEFAULT 'beginner'
    CHECK (difficulty IN ('beginner', 'intermediate', 'advanced')),
  common_mistakes jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_published boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sentence_structures_cat_num
  ON public.sentence_structures (category_id, structure_number);
CREATE INDEX IF NOT EXISTS idx_sentence_structures_difficulty
  ON public.sentence_structures (difficulty);
CREATE INDEX IF NOT EXISTS idx_sentence_structures_published
  ON public.sentence_structures (is_published);
CREATE INDEX IF NOT EXISTS idx_sentence_structures_number
  ON public.sentence_structures (structure_number);

DROP TRIGGER IF EXISTS trg_sentence_structures_updated_at ON public.sentence_structures;
CREATE TRIGGER trg_sentence_structures_updated_at
  BEFORE UPDATE ON public.sentence_structures
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. Sentence Structure Examples (5 practical examples per structure)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sentence_structure_examples (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  structure_id uuid NOT NULL REFERENCES public.sentence_structures(id) ON DELETE CASCADE,
  english_sentence text NOT NULL,
  bangla_translation text NOT NULL DEFAULT '',
  example_order integer NOT NULL DEFAULT 1 CHECK (example_order >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (structure_id, example_order)
);

CREATE INDEX IF NOT EXISTS idx_sentence_examples_structure_order
  ON public.sentence_structure_examples (structure_id, example_order);

DROP TRIGGER IF EXISTS trg_sentence_examples_updated_at ON public.sentence_structure_examples;
CREATE TRIGGER trg_sentence_examples_updated_at
  BEFORE UPDATE ON public.sentence_structure_examples
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Sentence Structure Exercises (4 practice types)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sentence_structure_exercises (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  structure_id uuid NOT NULL REFERENCES public.sentence_structures(id) ON DELETE CASCADE,
  practice_type text NOT NULL
    CHECK (practice_type IN ('bn-to-en', 'fill-blank', 'sentence-completion', 'make-your-own')),
  prompt_english text NOT NULL DEFAULT '',
  prompt_bangla text NOT NULL DEFAULT '',
  hint_bangla text NOT NULL DEFAULT '',
  expected_answer text NOT NULL DEFAULT '',
  accepted_answers jsonb NOT NULL DEFAULT '[]'::jsonb,
  explanation_bangla text NOT NULL DEFAULT '',
  exercise_order integer NOT NULL DEFAULT 1 CHECK (exercise_order >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (structure_id, exercise_order)
);

CREATE INDEX IF NOT EXISTS idx_sentence_exercises_structure_order
  ON public.sentence_structure_exercises (structure_id, exercise_order);

DROP TRIGGER IF EXISTS trg_sentence_exercises_updated_at ON public.sentence_structure_exercises;
CREATE TRIGGER trg_sentence_exercises_updated_at
  BEFORE UPDATE ON public.sentence_structure_exercises
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. Row Level Security (RLS) Policies
-- ----------------------------------------------------------------------------
ALTER TABLE public.sentence_structure_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sentence_structures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sentence_structure_examples ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sentence_structure_exercises ENABLE ROW LEVEL SECURITY;

-- CATEGORIES policies
DROP POLICY IF EXISTS "Public can read published sentence categories" ON public.sentence_structure_categories;
CREATE POLICY "Public can read published sentence categories"
  ON public.sentence_structure_categories
  FOR SELECT
  TO anon, authenticated
  USING (is_published = true OR public.is_admin());

DROP POLICY IF EXISTS "Admins can insert sentence categories" ON public.sentence_structure_categories;
CREATE POLICY "Admins can insert sentence categories"
  ON public.sentence_structure_categories
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can update sentence categories" ON public.sentence_structure_categories;
CREATE POLICY "Admins can update sentence categories"
  ON public.sentence_structure_categories
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can delete sentence categories" ON public.sentence_structure_categories;
CREATE POLICY "Admins can delete sentence categories"
  ON public.sentence_structure_categories
  FOR DELETE
  TO authenticated
  USING (public.is_admin());

-- STRUCTURES policies
DROP POLICY IF EXISTS "Public can read published sentence structures" ON public.sentence_structures;
CREATE POLICY "Public can read published sentence structures"
  ON public.sentence_structures
  FOR SELECT
  TO anon, authenticated
  USING (is_published = true OR public.is_admin());

DROP POLICY IF EXISTS "Admins can insert sentence structures" ON public.sentence_structures;
CREATE POLICY "Admins can insert sentence structures"
  ON public.sentence_structures
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can update sentence structures" ON public.sentence_structures;
CREATE POLICY "Admins can update sentence structures"
  ON public.sentence_structures
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can delete sentence structures" ON public.sentence_structures;
CREATE POLICY "Admins can delete sentence structures"
  ON public.sentence_structures
  FOR DELETE
  TO authenticated
  USING (public.is_admin());

-- EXAMPLES policies
DROP POLICY IF EXISTS "Public can read examples of published structures" ON public.sentence_structure_examples;
CREATE POLICY "Public can read examples of published structures"
  ON public.sentence_structure_examples
  FOR SELECT
  TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.sentence_structures s
      WHERE s.id = structure_id
        AND (s.is_published = true OR public.is_admin())
    )
  );

DROP POLICY IF EXISTS "Admins can insert sentence examples" ON public.sentence_structure_examples;
CREATE POLICY "Admins can insert sentence examples"
  ON public.sentence_structure_examples
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can update sentence examples" ON public.sentence_structure_examples;
CREATE POLICY "Admins can update sentence examples"
  ON public.sentence_structure_examples
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can delete sentence examples" ON public.sentence_structure_examples;
CREATE POLICY "Admins can delete sentence examples"
  ON public.sentence_structure_examples
  FOR DELETE
  TO authenticated
  USING (public.is_admin());

-- EXERCISES policies
DROP POLICY IF EXISTS "Public can read exercises of published structures" ON public.sentence_structure_exercises;
CREATE POLICY "Public can read exercises of published structures"
  ON public.sentence_structure_exercises
  FOR SELECT
  TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.sentence_structures s
      WHERE s.id = structure_id
        AND (s.is_published = true OR public.is_admin())
    )
  );

DROP POLICY IF EXISTS "Admins can insert sentence exercises" ON public.sentence_structure_exercises;
CREATE POLICY "Admins can insert sentence exercises"
  ON public.sentence_structure_exercises
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can update sentence exercises" ON public.sentence_structure_exercises;
CREATE POLICY "Admins can update sentence exercises"
  ON public.sentence_structure_exercises
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can delete sentence exercises" ON public.sentence_structure_exercises;
CREATE POLICY "Admins can delete sentence exercises"
  ON public.sentence_structure_exercises
  FOR DELETE
  TO authenticated
  USING (public.is_admin());

-- ----------------------------------------------------------------------------
-- 6. Explicit Role Privileges (Defense-in-Depth Alongside RLS)
-- ----------------------------------------------------------------------------
GRANT SELECT ON
  public.sentence_structure_categories,
  public.sentence_structures,
  public.sentence_structure_examples,
  public.sentence_structure_exercises
TO anon, authenticated;

REVOKE INSERT, UPDATE, DELETE ON
  public.sentence_structure_categories,
  public.sentence_structures,
  public.sentence_structure_examples,
  public.sentence_structure_exercises
FROM anon;

GRANT INSERT, UPDATE, DELETE ON
  public.sentence_structure_categories,
  public.sentence_structures,
  public.sentence_structure_examples,
  public.sentence_structure_exercises
TO authenticated;

NOTIFY pgrst, 'reload schema';
