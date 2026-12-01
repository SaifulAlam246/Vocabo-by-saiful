import { isSupabaseConfigured, supabase } from '../lib/supabaseClient';
import {
  SentenceDifficulty,
  SentencePracticeType,
  SentenceStructure,
  SentenceStructureCategory,
  SentenceStructureExample,
  SentenceStructureExercise,
  SentenceStructureMistake,
  SentenceStructureSetupStatus,
} from '../types/sentenceStructures';
import {
  STARTER_SENTENCE_CATEGORIES,
  STARTER_SENTENCE_STRUCTURES,
} from '../data/sampleSentenceStructures';
import { formatSupabaseError, isMissingTableError } from './supabaseVocabService';
import { invalidateCachedSentenceModule } from '../utils/sentenceProgress';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isValidUuid(val: string | undefined): val is string {
  return Boolean(val && UUID_REGEX.test(val));
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function getClient() {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase is not configured.');
  }
  return supabase;
}

const SENTENCE_TABLES = [
  'sentence_structure_categories',
  'sentence_structures',
  'sentence_structure_examples',
  'sentence_structure_exercises',
] as const;

export async function verifySentenceTablesSetup(): Promise<SentenceStructureSetupStatus> {
  const client = getClient();
  const results = await Promise.all(
    SENTENCE_TABLES.map(async (tableName) => {
      const { error } = await client.from(tableName).select('id', { count: 'exact', head: true });
      return error ? tableName : null;
    })
  );
  const missingTables: string[] = results.filter(
    (name): name is NonNullable<typeof name> => name !== null
  );

  return {
    checkedAt: new Date().toISOString(),
    ready: missingTables.length === 0,
    missingTables,
    summary:
      missingTables.length === 0
        ? 'All 4 Sentence Structures tables and RLS policies are ready.'
        : `Sentence Structures tables missing (${missingTables.join(', ')}). Run supabase/migrations/003_sentence_structures_schema.sql in Supabase SQL Editor.`,
  };
}

interface DbCategoryRow {
  id: string;
  slug: string;
  name: string;
  bangla_name: string | null;
  description: string | null;
  display_order: number;
  is_published: boolean;
  created_at?: string;
  updated_at?: string;
}

interface DbStructureRow {
  id: string;
  client_key: string | null;
  category_id: string;
  structure_number: number;
  pattern_title: string;
  bangla_meaning: string | null;
  explanation_bangla: string | null;
  formula: string | null;
  usage_note: string | null;
  difficulty: SentenceDifficulty;
  common_mistakes: unknown;
  is_published: boolean;
  created_at: string;
  updated_at: string;
}

interface DbExampleRow {
  id: string;
  structure_id: string;
  english_sentence: string;
  bangla_translation: string | null;
  example_order: number;
}

interface DbExerciseRow {
  id: string;
  structure_id: string;
  practice_type: SentencePracticeType;
  prompt_english: string | null;
  prompt_bangla: string | null;
  hint_bangla: string | null;
  expected_answer: string | null;
  accepted_answers: unknown;
  explanation_bangla: string | null;
  exercise_order: number;
}

function parseMistakes(raw: unknown): SentenceStructureMistake[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item, idx) => {
      if (!item || typeof item !== 'object') return null;
      const obj = item as Record<string, unknown>;
      return {
        id: typeof obj.id === 'string' && obj.id ? obj.id : `mis_${idx + 1}`,
        incorrect: String(obj.incorrect ?? ''),
        correct: String(obj.correct ?? ''),
        explanationBangla: String(obj.explanationBangla ?? obj.explanation_bangla ?? ''),
      };
    })
    .filter((item): item is SentenceStructureMistake => Boolean(item && (item.incorrect || item.correct)));
}

function parseStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => String(item ?? '').trim()).filter(Boolean);
}

const CATEGORY_COLUMNS =
  'id, slug, name, bangla_name, description, display_order, is_published, created_at, updated_at';
const STRUCTURE_COLUMNS =
  'id, client_key, category_id, structure_number, pattern_title, bangla_meaning, explanation_bangla, formula, usage_note, difficulty, common_mistakes, is_published, created_at, updated_at';
const EXAMPLE_COLUMNS = 'id, structure_id, english_sentence, bangla_translation, example_order';
const EXERCISE_COLUMNS =
  'id, structure_id, practice_type, prompt_english, prompt_bangla, hint_bangla, expected_answer, accepted_answers, explanation_bangla, exercise_order';

/**
 * Fetches up to 1,000 rows cleanly per batched page for 300+ structure scalability.
 */
async function fetchAllRowsPaged<T>(
  table: string,
  selectColumns: string,
  orderCol: string
): Promise<T[]> {
  const client = getClient();
  const pageSize = 1000;
  const rows: T[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await client
      .from(table)
      .select(selectColumns)
      .order(orderCol, { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) throw error;
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

export async function fetchSentenceModuleFromSupabase(): Promise<{
  categories: SentenceStructureCategory[];
  structures: SentenceStructure[];
  tablesMissing: boolean;
}> {
  const client = getClient();

  const { data: catData, error: catError } = await client
    .from('sentence_structure_categories')
    .select(CATEGORY_COLUMNS)
    .order('display_order', { ascending: true });

  if (catError) {
    if (isMissingTableError(catError)) {
      return {
        categories: [],
        structures: [],
        tablesMissing: true,
      };
    }
    throw catError;
  }

  const categories: SentenceStructureCategory[] = ((catData ?? []) as DbCategoryRow[]).map((c) => ({
    id: c.id,
    slug: c.slug,
    name: c.name,
    banglaName: c.bangla_name ?? '',
    description: c.description ?? '',
    displayOrder: c.display_order,
    isPublished: c.is_published,
    createdAt: c.created_at,
    updatedAt: c.updated_at,
  }));

  const [structureRows, exampleRows, exerciseRows] = await Promise.all([
    fetchAllRowsPaged<DbStructureRow>('sentence_structures', STRUCTURE_COLUMNS, 'structure_number'),
    fetchAllRowsPaged<DbExampleRow>('sentence_structure_examples', EXAMPLE_COLUMNS, 'example_order'),
    fetchAllRowsPaged<DbExerciseRow>('sentence_structure_exercises', EXERCISE_COLUMNS, 'exercise_order'),
  ]);

  const examplesByStructure = new Map<string, SentenceStructureExample[]>();
  for (const row of exampleRows) {
    const list = examplesByStructure.get(row.structure_id) ?? [];
    list.push({
      id: row.id,
      english: row.english_sentence,
      bangla: row.bangla_translation ?? '',
      exampleOrder: row.example_order,
    });
    examplesByStructure.set(row.structure_id, list);
  }

  const exercisesByStructure = new Map<string, SentenceStructureExercise[]>();
  for (const row of exerciseRows) {
    const list = exercisesByStructure.get(row.structure_id) ?? [];
    list.push({
      id: row.id,
      practiceType: row.practice_type,
      promptEnglish: row.prompt_english ?? '',
      promptBangla: row.prompt_bangla ?? '',
      hintBangla: row.hint_bangla ?? '',
      expectedAnswer: row.expected_answer ?? '',
      acceptedAnswers: parseStringArray(row.accepted_answers),
      explanationBangla: row.explanation_bangla ?? '',
      exerciseOrder: row.exercise_order,
    });
    exercisesByStructure.set(row.structure_id, list);
  }

  const structures: SentenceStructure[] = structureRows.map((s) => ({
    id: s.id,
    clientKey: s.client_key ?? undefined,
    categoryId: s.category_id,
    structureNumber: s.structure_number,
    title: s.pattern_title,
    banglaMeaning: s.bangla_meaning ?? '',
    explanationBangla: s.explanation_bangla ?? '',
    formula: s.formula ?? '',
    usageNote: s.usage_note ?? '',
    difficulty: s.difficulty,
    commonMistakes: parseMistakes(s.common_mistakes),
    examples: (examplesByStructure.get(s.id) ?? []).sort(
      (a, b) => a.exampleOrder - b.exampleOrder
    ),
    exercises: (exercisesByStructure.get(s.id) ?? []).sort(
      (a, b) => a.exerciseOrder - b.exerciseOrder
    ),
    isPublished: s.is_published,
    createdAt: s.created_at,
    updatedAt: s.updated_at,
  }));

  return {
    categories,
    structures,
    tablesMissing: false,
  };
}

export async function upsertSentenceCategory(input: {
  id?: string;
  slug?: string;
  name: string;
  banglaName: string;
  description: string;
  displayOrder: number;
  isPublished?: boolean;
}): Promise<SentenceStructureCategory> {
  const client = getClient();
  const id = isValidUuid(input.id) ? input.id : makeUuid();
  const slug =
    input.slug?.trim() ||
    input.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') ||
    `category-${Date.now()}`;

  const payload = {
    id,
    slug,
    name: input.name.trim(),
    bangla_name: input.banglaName.trim(),
    description: input.description.trim(),
    display_order: Math.max(1, Math.floor(input.displayOrder)),
    is_published: input.isPublished ?? true,
  };

  const { data, error } = await client
    .from('sentence_structure_categories')
    .upsert(payload, { onConflict: 'id' })
    .select('*')
    .single();

  if (error) {
    throw new Error(formatSupabaseError(error));
  }

  invalidateCachedSentenceModule();
  const row = data as DbCategoryRow;
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    banglaName: row.bangla_name ?? '',
    description: row.description ?? '',
    displayOrder: row.display_order,
    isPublished: row.is_published,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function deleteSentenceCategory(categoryId: string): Promise<void> {
  const client = getClient();
  const { error } = await client
    .from('sentence_structure_categories')
    .delete()
    .eq('id', categoryId);

  if (error) {
    throw new Error(formatSupabaseError(error));
  }
  invalidateCachedSentenceModule();
}

export async function saveSentenceStructure(
  structure: SentenceStructure
): Promise<SentenceStructure> {
  const client = getClient();
  const structureId = isValidUuid(structure.id) ? structure.id : makeUuid();

  const structurePayload = {
    id: structureId,
    client_key: structure.clientKey || null,
    category_id: structure.categoryId,
    structure_number: Math.max(1, Math.floor(structure.structureNumber)),
    pattern_title: structure.title.trim(),
    bangla_meaning: structure.banglaMeaning.trim(),
    explanation_bangla: structure.explanationBangla.trim(),
    formula: structure.formula.trim(),
    usage_note: structure.usageNote.trim(),
    difficulty: structure.difficulty,
    common_mistakes: structure.commonMistakes.map((m, idx) => ({
      id: m.id || `mis_${idx + 1}`,
      incorrect: m.incorrect.trim(),
      correct: m.correct.trim(),
      explanationBangla: m.explanationBangla.trim(),
    })),
    is_published: structure.isPublished,
  };

  const { data: savedRow, error: structError } = await client
    .from('sentence_structures')
    .upsert(structurePayload, { onConflict: 'id' })
    .select('*')
    .single();

  if (structError) {
    throw new Error(formatSupabaseError(structError));
  }

  // Replace examples cleanly
  const { error: delExErr } = await client
    .from('sentence_structure_examples')
    .delete()
    .eq('structure_id', structureId);
  if (delExErr) throw new Error(formatSupabaseError(delExErr));

  const validExamples = structure.examples
    .filter((ex) => ex.english.trim())
    .map((ex, idx) => ({
      id: isValidUuid(ex.id) ? ex.id : makeUuid(),
      structure_id: structureId,
      english_sentence: ex.english.trim(),
      bangla_translation: ex.bangla.trim(),
      example_order: idx + 1,
    }));

  if (validExamples.length > 0) {
    const { error: insExErr } = await client
      .from('sentence_structure_examples')
      .insert(validExamples);
    if (insExErr) throw new Error(formatSupabaseError(insExErr));
  }

  // Replace exercises cleanly
  const { error: delExeErr } = await client
    .from('sentence_structure_exercises')
    .delete()
    .eq('structure_id', structureId);
  if (delExeErr) throw new Error(formatSupabaseError(delExeErr));

  const validExercises = structure.exercises
    .filter((ex) => ex.promptBangla.trim() || ex.promptEnglish.trim())
    .map((ex, idx) => ({
      id: isValidUuid(ex.id) ? ex.id : makeUuid(),
      structure_id: structureId,
      practice_type: ex.practiceType,
      prompt_english: ex.promptEnglish.trim(),
      prompt_bangla: ex.promptBangla.trim(),
      hint_bangla: ex.hintBangla.trim(),
      expected_answer: ex.expectedAnswer.trim(),
      accepted_answers: ex.acceptedAnswers.map((a) => a.trim()).filter(Boolean),
      explanation_bangla: ex.explanationBangla.trim(),
      exercise_order: idx + 1,
    }));

  if (validExercises.length > 0) {
    const { error: insExeErr } = await client
      .from('sentence_structure_exercises')
      .insert(validExercises);
    if (insExeErr) throw new Error(formatSupabaseError(insExeErr));
  }

  invalidateCachedSentenceModule();
  const row = savedRow as DbStructureRow;
  return {
    ...structure,
    id: row.id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function deleteSentenceStructure(structureId: string): Promise<void> {
  const client = getClient();
  const { error } = await client
    .from('sentence_structures')
    .delete()
    .eq('id', structureId);

  if (error) {
    throw new Error(formatSupabaseError(error));
  }
  invalidateCachedSentenceModule();
}

export async function seedStarterSentenceStructures(): Promise<{
  categoriesSeeded: number;
  structuresSeeded: number;
}> {
  const client = getClient();

  const { data: existingCats, error: catReadErr } = await client
    .from('sentence_structure_categories')
    .select('id, slug');
  if (catReadErr) throw new Error(formatSupabaseError(catReadErr));

  const slugToId = new Map<string, string>();
  for (const row of existingCats ?? []) {
    slugToId.set(String((row as { slug: string }).slug), String((row as { id: string }).id));
  }

  let categoriesSeeded = 0;
  const starterIdToRealId = new Map<string, string>();

  for (const cat of STARTER_SENTENCE_CATEGORIES) {
    const existingId = slugToId.get(cat.slug);
    if (existingId) {
      starterIdToRealId.set(cat.id, existingId);
      continue;
    }
    const created = await upsertSentenceCategory({
      slug: cat.slug,
      name: cat.name,
      banglaName: cat.banglaName,
      description: cat.description,
      displayOrder: cat.displayOrder,
      isPublished: true,
    });
    starterIdToRealId.set(cat.id, created.id);
    categoriesSeeded++;
  }

  const { data: existingStructs, error: structReadErr } = await client
    .from('sentence_structures')
    .select('id, client_key');
  if (structReadErr) throw new Error(formatSupabaseError(structReadErr));

  const existingClientKeys = new Set(
    (existingStructs ?? [])
      .map((r) => (r as { client_key: string | null }).client_key)
      .filter(Boolean)
  );

  let structuresSeeded = 0;
  for (const starter of STARTER_SENTENCE_STRUCTURES) {
    if (starter.clientKey && existingClientKeys.has(starter.clientKey)) {
      continue;
    }
    const realCategoryId = starterIdToRealId.get(starter.categoryId);
    if (!realCategoryId) continue;

    await saveSentenceStructure({
      ...starter,
      id: makeUuid(),
      categoryId: realCategoryId,
    });
    structuresSeeded++;
  }

  invalidateCachedSentenceModule();
  return { categoriesSeeded, structuresSeeded };
}
