import { isSupabaseConfigured, supabase } from '../lib/supabaseClient';
import { ApiResponseError, parseJsonApiResponse } from '../utils/apiResponse';
import {
  SentenceDifficulty,
  SentencePracticeType,
  SentenceStructure,
  SentenceStructureCategory,
} from '../types/sentenceStructures';

export interface AiGeneratedStructurePayload {
  title: string;
  banglaMeaning: string;
  explanationBangla: string;
  formula: string;
  difficulty: SentenceDifficulty;
  categorySlug: string;
  categoryName: string;
  usageNote: string;
  examples: Array<{ english: string; bangla: string }>;
  commonMistakes: Array<{
    incorrect: string;
    correct: string;
    explanationBangla: string;
  }>;
  exercises: Array<{
    practiceType: SentencePracticeType;
    promptEnglish: string;
    promptBangla: string;
    hintBangla: string;
    expectedAnswer: string;
    acceptedAnswers: string[];
    explanationBangla: string;
  }>;
}

export interface GenerateStructureResult {
  model: string;
  draft: SentenceStructure;
  matchedCategoryName: string;
}

export interface PracticeAiEvaluationRequest {
  practiceType: SentencePracticeType;
  structureTitle: string;
  formula: string;
  banglaMeaning: string;
  promptEnglish: string;
  promptBangla: string;
  expectedAnswer: string;
  acceptedAnswers: string[];
  userAnswer: string;
}

export interface PracticeAiEvaluationResult {
  model?: string;
  isCorrect: boolean;
  feedbackBangla: string;
  explanationBangla: string;
  correctedExample?: string;
}

export { ApiResponseError };

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (timedOut) {
      throw new ApiResponseError(
        `AI request timed out after ${Math.round(timeoutMs / 1000)}s. Please try again.`,
        504
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function getAdminBearerToken(): Promise<string> {
  if (!supabase) {
    throw new ApiResponseError('Supabase is not configured. Admin sign-in is required.', 401);
  }
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session?.access_token) {
    throw new ApiResponseError('Your Admin session has expired. Please sign in again.', 401);
  }
  return data.session.access_token;
}

export async function getUserBearerTokenForAi(): Promise<string | null> {
  if (!isSupabaseConfigured || !supabase) {
    return null;
  }
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session?.access_token) {
    throw new ApiResponseError('Please sign in to use AI practice features.', 401);
  }
  return data.session.access_token;
}

function makeTempId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export async function generateSentenceStructureWithAi(
  pattern: string,
  categories: SentenceStructureCategory[],
  nextStructureNumber: number,
  signal?: AbortSignal
): Promise<GenerateStructureResult> {
  const cleanedPattern = pattern.trim();
  if (!cleanedPattern) {
    throw new Error('Enter a sentence structure pattern before clicking Generate with AI.');
  }

  const token = await getAdminBearerToken();
  const res = await fetchWithTimeout(
    '/api/admin/generate-structure',
    {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        pattern: cleanedPattern,
        categories: categories.map((c) => ({
          id: c.id,
          slug: c.slug,
          name: c.name,
          banglaName: c.banglaName,
        })),
      }),
    },
    60_000,
    signal
  );

  const payload = await parseJsonApiResponse<{
    model?: string;
    structure?: AiGeneratedStructurePayload;
  }>(res, '/api/admin/generate-structure');

  const raw = payload.structure;
  if (!raw || typeof raw !== 'object') {
    throw new Error('Server did not return a generated sentence structure.');
  }

  const matchedCat =
    categories.find(
      (c) =>
        c.slug.toLowerCase() === (raw.categorySlug || '').toLowerCase() ||
        c.name.toLowerCase() === (raw.categoryName || '').toLowerCase()
    ) || categories[0];

  if (!matchedCat) {
    throw new Error('Create or seed at least one category before generating a structure.');
  }

  const now = new Date().toISOString();
  const draft: SentenceStructure = {
    id: makeTempId('str_ai'),
    categoryId: matchedCat.id,
    structureNumber: nextStructureNumber,
    title: raw.title || cleanedPattern,
    banglaMeaning: raw.banglaMeaning || '',
    explanationBangla: raw.explanationBangla || '',
    formula: raw.formula || '',
    usageNote: raw.usageNote || '',
    difficulty: raw.difficulty || 'beginner',
    examples: (raw.examples || []).map((ex, idx) => ({
      id: makeTempId(`ex_${idx + 1}`),
      english: ex.english,
      bangla: ex.bangla,
      exampleOrder: idx + 1,
    })),
    commonMistakes: (raw.commonMistakes || []).map((m, idx) => ({
      id: makeTempId(`mis_${idx + 1}`),
      incorrect: m.incorrect,
      correct: m.correct,
      explanationBangla: m.explanationBangla,
    })),
    exercises: (raw.exercises || []).map((exe, idx) => ({
      id: makeTempId(`exe_${idx + 1}`),
      practiceType: exe.practiceType,
      promptEnglish: exe.promptEnglish,
      promptBangla: exe.promptBangla,
      hintBangla: exe.hintBangla,
      expectedAnswer: exe.expectedAnswer,
      acceptedAnswers: Array.isArray(exe.acceptedAnswers) ? exe.acceptedAnswers : [],
      explanationBangla: exe.explanationBangla,
      exerciseOrder: idx + 1,
    })),
    isPublished: true,
    createdAt: now,
    updatedAt: now,
  };

  return {
    model: payload.model || 'AI',
    draft,
    matchedCategoryName: matchedCat.name,
  };
}

export async function evaluateSentenceAnswerWithAi(
  input: PracticeAiEvaluationRequest,
  signal?: AbortSignal
): Promise<PracticeAiEvaluationResult> {
  const token = await getUserBearerTokenForAi();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetchWithTimeout(
    '/api/sentence-practice/evaluate',
    {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: JSON.stringify(input),
    },
    22_000,
    signal
  );

  return parseJsonApiResponse<PracticeAiEvaluationResult>(
    res,
    '/api/sentence-practice/evaluate'
  );
}
