import { Lesson, VocabWord } from '../types/vocab';
import {
  SentenceStructure,
  SentenceStructureCategory,
} from '../types/sentenceStructures';
import {
  PracticeCategory,
  PracticeDifficulty,
  PracticeExerciseType,
  PracticeQuestion,
} from '../types/practiceStudio';
import { ApiResponseError, getUserBearerTokenForAi } from './aiSentenceService';
import { emitSessionExpiredEvent, SESSION_EXPIRED_MESSAGE } from '../lib/sessionLifetime';

export interface PracticeGeneratePayloadInput {
  category: PracticeCategory;
  questionCount: 5 | 10 | 15 | 20;
  difficulty: PracticeDifficulty;
  words: Array<{ word: VocabWord; lesson: Lesson; isWeak?: boolean }>;
  structures: Array<{ structure: SentenceStructure; categoryName?: string; isWeak?: boolean }>;
}

export interface PracticeGenerateResponse {
  model: string;
  primaryQuestions: PracticeQuestion[];
  adaptiveReserve: PracticeQuestion[];
}

export interface PracticeEvaluatePayloadInput {
  domain: 'vocabulary' | 'sentence-structures';
  exerciseType: PracticeExerciseType;
  sourceLabel: string;
  promptTitle: string;
  promptEnglish: string;
  promptBangla: string;
  expectedAnswer: string;
  acceptedAnswers: string[];
  explanationBangla: string;
  userAnswer: string;
}

export interface PracticeEvaluateResponse {
  model?: string;
  isCorrect: boolean;
  feedbackBangla: string;
  explanationBangla: string;
  correctedExample?: string;
}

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
        `AI Practice Studio request timed out after ${Math.round(timeoutMs / 1000)}s. Please try again.`,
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

async function parseJsonApiResponse<T>(res: Response, routeLabel: string): Promise<T> {
  const rawText = await res.text();
  const trimmed = rawText.trim();

  if (!trimmed) {
    throw new ApiResponseError(
      `API route ${routeLabel} returned an empty response (HTTP ${res.status}).`,
      res.status
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    const looksLikeHtml = trimmed.startsWith('<') || /<!doctype html/i.test(trimmed);
    if (looksLikeHtml) {
      throw new ApiResponseError(
        `API route ${routeLabel} returned HTML instead of JSON (HTTP ${res.status}). Ensure the backend API server is running.`,
        res.status
      );
    }
    throw new ApiResponseError(
      `API route ${routeLabel} returned invalid JSON (HTTP ${res.status}).`,
      res.status
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ApiResponseError(
      `API route ${routeLabel} returned an unexpected JSON shape (HTTP ${res.status}).`,
      res.status
    );
  }

  const record = parsed as Record<string, unknown>;
  if (!res.ok) {
    const msg =
      typeof record.error === 'string' && record.error.trim()
        ? record.error.trim()
        : `Request to ${routeLabel} failed (HTTP ${res.status}).`;
    if (res.status === 401 && (record.expired === true || msg === SESSION_EXPIRED_MESSAGE)) {
      emitSessionExpiredEvent();
    }
    throw new ApiResponseError(msg, res.status);
  }

  return parsed as T;
}

function samplePool<T>(items: T[], limit: number, prioritizeWeak: (item: T) => boolean): T[] {
  const weak = items.filter(prioritizeWeak);
  const regular = items.filter((item) => !prioritizeWeak(item));

  const shuffle = <X>(arr: X[]): X[] => {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  };

  return [...shuffle(weak), ...shuffle(regular)].slice(0, limit);
}

export async function generatePracticeSessionWithAi(
  input: PracticeGeneratePayloadInput,
  signal?: AbortSignal
): Promise<PracticeGenerateResponse> {
  const sampledWords = samplePool(input.words, 45, (item) => Boolean(item.isWeak));
  const sampledStructures = samplePool(input.structures, 24, (item) => Boolean(item.isWeak));

  const token = await getUserBearerTokenForAi();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetchWithTimeout(
    '/api/practice-studio/generate',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        category: input.category,
        questionCount: input.questionCount,
        difficulty: input.difficulty,
        words: sampledWords.map(({ word, lesson, isWeak }) => ({
          id: word.id,
          word: word.word,
          partOfSpeech: word.partOfSpeech,
          cefrLevel: word.cefrLevel,
          banglaMeaning: word.banglaMeaning,
          exampleSentence: word.exampleSentence,
          banglaTranslation: word.banglaTranslation,
          synonyms: word.synonyms.map((s) => s.term).filter(Boolean),
          antonyms: word.antonyms.map((a) => a.term).filter(Boolean),
          lessonId: lesson.id,
          lessonCode: lesson.lessonCode,
          isWeak: Boolean(isWeak),
        })),
        structures: sampledStructures.map(({ structure, categoryName, isWeak }) => ({
          id: structure.id,
          title: structure.title,
          banglaMeaning: structure.banglaMeaning,
          explanationBangla: structure.explanationBangla,
          formula: structure.formula,
          difficulty: structure.difficulty,
          categoryName,
          examples: structure.examples.slice(0, 3).map((ex) => ({
            english: ex.english,
            bangla: ex.bangla,
          })),
          commonMistakes: structure.commonMistakes.slice(0, 2).map((m) => ({
            incorrect: m.incorrect,
            correct: m.correct,
          })),
          isWeak: Boolean(isWeak),
        })),
      }),
    },
    65_000,
    signal
  );

  const payload = await parseJsonApiResponse<{
    model?: string;
    primaryQuestions?: PracticeQuestion[];
    adaptiveReserve?: PracticeQuestion[];
  }>(res, '/api/practice-studio/generate');

  if (!Array.isArray(payload.primaryQuestions) || payload.primaryQuestions.length === 0) {
    throw new Error('Server did not return generated practice exercises.');
  }

  return {
    model: payload.model || 'AI',
    primaryQuestions: payload.primaryQuestions,
    adaptiveReserve: Array.isArray(payload.adaptiveReserve) ? payload.adaptiveReserve : [],
  };
}

export async function evaluatePracticeAnswerWithAi(
  input: PracticeEvaluatePayloadInput,
  signal?: AbortSignal
): Promise<PracticeEvaluateResponse> {
  const token = await getUserBearerTokenForAi();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetchWithTimeout(
    '/api/practice-studio/evaluate',
    {
      method: 'POST',
      headers,
      body: JSON.stringify(input),
    },
    22_000,
    signal
  );

  return parseJsonApiResponse<PracticeEvaluateResponse>(
    res,
    '/api/practice-studio/evaluate'
  );
}

export function buildCategoryNameLookup(
  categories: SentenceStructureCategory[]
): Map<string, string> {
  return new Map(categories.map((c) => [c.id, c.name]));
}
