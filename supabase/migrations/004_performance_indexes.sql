-- Saiful's Vocab: Performance Indexes & Query Optimization (Additive & Idempotent)
-- Safe to run multiple times on existing Supabase databases without altering data or RLS policies.

-- 1. Vocabulary curriculum composite & lookup indexes (scales to 3,000+ words / 300+ lessons)
CREATE INDEX IF NOT EXISTS idx_parts_part_number
  ON public.parts (part_number);

CREATE INDEX IF NOT EXISTS idx_lessons_pub_part_lesson
  ON public.lessons (is_published, part_number, lesson_number);

CREATE INDEX IF NOT EXISTS idx_lessons_part_id_lesson_num
  ON public.lessons (part_id, lesson_number);

CREATE INDEX IF NOT EXISTS idx_vocab_words_lesson_order
  ON public.vocabulary_words (lesson_id, word_order);

CREATE INDEX IF NOT EXISTS idx_vocab_words_cefr_level
  ON public.vocabulary_words (cefr_level);

CREATE INDEX IF NOT EXISTS idx_vocab_words_part_of_speech
  ON public.vocabulary_words (part_of_speech);

CREATE INDEX IF NOT EXISTS idx_vocab_words_lower_word
  ON public.vocabulary_words (lower(word) text_pattern_ops);

CREATE INDEX IF NOT EXISTS idx_stories_lesson_id
  ON public.stories (lesson_id);

CREATE INDEX IF NOT EXISTS idx_story_reviews_lesson_id
  ON public.story_word_reviews (lesson_id);

-- 2. Sentence Structures module composite indexes (scales to 300+ structures)
CREATE INDEX IF NOT EXISTS idx_sentence_cats_pub_order
  ON public.sentence_structure_categories (is_published, display_order);

CREATE INDEX IF NOT EXISTS idx_sentence_structs_pub_num
  ON public.sentence_structures (is_published, structure_number);

CREATE INDEX IF NOT EXISTS idx_sentence_structs_cat_pub_num
  ON public.sentence_structures (category_id, is_published, structure_number);

CREATE INDEX IF NOT EXISTS idx_sentence_examples_struct_order
  ON public.sentence_structure_examples (structure_id, example_order);

CREATE INDEX IF NOT EXISTS idx_sentence_exercises_struct_order
  ON public.sentence_structure_exercises (structure_id, exercise_order);

-- 3. Optional pg_trgm search acceleration (gracefully skipped if extension privileges are restricted)
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
  CREATE INDEX IF NOT EXISTS idx_vocab_words_trgm_word
    ON public.vocabulary_words USING gin (word gin_trgm_ops);
  CREATE INDEX IF NOT EXISTS idx_sentence_structs_trgm_title
    ON public.sentence_structures USING gin (pattern_title gin_trgm_ops);
EXCEPTION
  WHEN OTHERS THEN
    NULL;
END $$;

NOTIFY pgrst, 'reload schema';
