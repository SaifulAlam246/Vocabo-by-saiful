import { supabase } from '../lib/supabaseClient';
import { StoryReviewItem, TermMeaning } from '../types/vocab';

export interface WordInputSpec {
  word: string;
  partOfSpeech?: string;
  cefrLevel?: string;
}

export interface AiGeneratedVocabItem {
  id: string;
  word: string;
  partOfSpeech: string;
  cefrLevel: string;
  banglaMeaning: string;
  exampleSentence: string;
  banglaTranslation: string;
  synonyms: TermMeaning[];
  antonyms: TermMeaning[];
}

export interface AiGeneratedLessonBatch {
  model: string;
  entries: AiGeneratedVocabItem[];
  story: string;
  banglaSummary: string;
  storyWordReview: StoryReviewItem[];
  storyWordReviewRaw: string;
}

export interface ParsedWordInputResult {
  words: string[];
  items: WordInputSpec[];
  duplicatesInInput: string[];
  invalidEntries: string[];
}

const POS_ABBREV_MAP: Record<string, string> = {
  n: 'noun',
  noun: 'noun',
  v: 'verb',
  verb: 'verb',
  adj: 'adjective',
  adjective: 'adjective',
  adv: 'adverb',
  adverb: 'adverb',
  prep: 'preposition',
  preposition: 'preposition',
  conj: 'conjunction',
  conjunction: 'conjunction',
  pron: 'pronoun',
  pronoun: 'pronoun',
  det: 'determiner',
  determiner: 'determiner',
  exclam: 'exclamation',
  excl: 'exclamation',
  exclamation: 'exclamation',
  interj: 'interjection',
  interjection: 'interjection',
  aux: 'auxiliary verb',
  auxiliary: 'auxiliary verb',
  modal: 'modal verb',
  'modal verb': 'modal verb',
  num: 'number',
  number: 'number',
  art: 'article',
  article: 'article',
  phr: 'phrase',
  phrase: 'phrase',
  'phrasal verb': 'phrasal verb',
  idiom: 'idiom',
  'indefinite article': 'indefinite article',
  'definite article': 'definite article',
};

const POS_TOKEN_PATTERN =
  '(?:phrasal\\s+verb|modal\\s+verb|indefinite\\s+article|definite\\s+article|noun|verb|adjective|adverb|preposition|conjunction|pronoun|determiner|exclamation|interjection|auxiliary|number|article|idiom|phrase|exclam\\.?|excl\\.?|interj\\.?|prep\\.?|conj\\.?|pron\\.?|det\\.?|aux\\.?|modal\\.?|adj\\.?|adv\\.?|num\\.?|phr\\.?|art\\.?|n\\.?|v\\.?)';

function normalizePosHint(rawPos: string | undefined): string | undefined {
  if (!rawPos) return undefined;
  const cleaned = rawPos.trim();
  if (!cleaned) return undefined;
  const parts = cleaned
    .split(/\s*[,/&]\s*/)
    .map((token) => {
      const key = token.replace(/\.+$/, '').trim().toLowerCase();
      return POS_ABBREV_MAP[key] || token.trim().toLowerCase();
    })
    .filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : undefined;
}

export function parseWordSpecLine(rawChunk: string): WordInputSpec | null {
  let working = rawChunk
    .replace(/^\s*\d+\s*[.):\-–—]\s*/, '')
    .replace(/^[-*•]+\s*/, '')
    .trim();
  if (!working) return null;

  let cefrLevel: string | undefined;
  let partOfSpeech: string | undefined;

  const extractCefrFromEnd = () => {
    const match = working.match(
      /^(.+?)(?:[\s,|/\-–—()[\]]+)(A1|A2|B1|B2|C1|C2)\s*[)\]]*\s*$/i
    );
    if (match && match[1].trim()) {
      cefrLevel = match[2].toUpperCase();
      working = match[1].replace(/[\s,|/\-–—([\]]+$/, '').trim();
    }
  };

  const extractPosFromEnd = () => {
    const parenRegex = new RegExp(
      `^(.+?)\\s*[(\\[]\\s*(${POS_TOKEN_PATTERN}(?:\\s*[,/&]\\s*${POS_TOKEN_PATTERN})*)\\s*[)\\]]\\s*$`,
      'i'
    );
    const parenMatch = working.match(parenRegex);
    if (parenMatch && parenMatch[1].trim()) {
      partOfSpeech = normalizePosHint(parenMatch[2]);
      working = parenMatch[1].replace(/[\s,|/\-–—([\]]+$/, '').trim();
      return;
    }

    const trailRegex = new RegExp(
      `^(.+?)(?:\\s+|(?:\\s*[-–—|/:,]\\s*))(${POS_TOKEN_PATTERN}(?:\\s*[,/&]\\s*${POS_TOKEN_PATTERN})*)\\s*$`,
      'i'
    );
    const trailMatch = working.match(trailRegex);
    if (trailMatch && trailMatch[1].trim()) {
      partOfSpeech = normalizePosHint(trailMatch[2]);
      working = trailMatch[1].replace(/[\s,|/\-–—([\]]+$/, '').trim();
    }
  };

  extractCefrFromEnd();
  extractPosFromEnd();
  if (!cefrLevel) {
    extractCefrFromEnd();
  }

  return {
    word: working.trim(),
    partOfSpeech,
    cefrLevel,
  };
}

export function parseWordListInput(raw: string): ParsedWordInputResult {
  const lineChunks = raw
    .split(/[\n;]+/)
    .map((line) => line.trim())
    .filter(Boolean);

  const rawChunks: string[] = [];
  for (const line of lineChunks) {
    if (line.includes(',')) {
      const parsedAsSingle = parseWordSpecLine(line);
      if (parsedAsSingle?.partOfSpeech || parsedAsSingle?.cefrLevel) {
        rawChunks.push(line);
      } else {
        for (const piece of line.split(',')) {
          const trimmed = piece.trim();
          if (trimmed) rawChunks.push(trimmed);
        }
      }
    } else {
      rawChunks.push(line);
    }
  }

  const items: WordInputSpec[] = [];
  const words: string[] = [];
  const seen = new Set<string>();
  const duplicatesInInput: string[] = [];
  const invalidEntries: string[] = [];

  for (const chunk of rawChunks) {
    const spec = parseWordSpecLine(chunk);
    if (!spec || !spec.word) continue;

    if (!/^[A-Za-z][A-Za-z\s'\-/]*$/.test(spec.word) || spec.word.length > 60) {
      invalidEntries.push(chunk);
    }

    items.push(spec);
    words.push(spec.word);

    const lower = spec.word.toLowerCase();
    if (seen.has(lower)) {
      duplicatesInInput.push(spec.word);
    } else {
      seen.add(lower);
    }
  }

  return {
    words,
    items,
    duplicatesInInput,
    invalidEntries,
  };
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
      throw new Error(
        `Vocabulary AI request timed out after ${Math.round(timeoutMs / 1000)}s. Please try again.`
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
    throw new Error('Supabase is not configured. Admin sign-in is required.');
  }
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session?.access_token) {
    throw new Error('Your Admin session has expired. Please sign in again.');
  }
  return data.session.access_token;
}

interface GenerateVocabApiPayload {
  error?: string;
  model?: string;
  entries?: unknown[];
  story?: unknown;
  banglaSummary?: unknown;
  storyWordReview?: unknown;
}

async function parseApiResponsePayload(res: Response): Promise<GenerateVocabApiPayload> {
  const rawText = await res.text();
  const trimmed = rawText.trim();

  if (!trimmed) {
    throw new Error(
      `The AI generator API returned an empty response (HTTP ${res.status}).`
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    const looksLikeHtml = trimmed.startsWith('<') || /<!doctype html/i.test(trimmed);
    if (looksLikeHtml) {
      throw new Error(
        `API route /api/admin/generate-vocab returned HTML instead of JSON (HTTP ${res.status}). Ensure the backend API route is running and not rewritten to index.html.`
      );
    }
    throw new Error(
      `API route /api/admin/generate-vocab returned invalid JSON (HTTP ${res.status}): ${trimmed.slice(0, 140)}`
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(
      `API route /api/admin/generate-vocab returned an unexpected JSON shape (HTTP ${res.status}).`
    );
  }

  const payload = parsed as GenerateVocabApiPayload;
  if (!res.ok) {
    throw new Error(payload.error || `AI generation failed (HTTP ${res.status}).`);
  }

  return payload;
}

function mapRawEntryToAiItem(raw: unknown, idx: number): AiGeneratedVocabItem {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const mapList = (val: unknown): TermMeaning[] => {
    if (!Array.isArray(val)) return [];
    return val
      .map((item) => {
        if (!item || typeof item !== 'object') return null;
        const r = item as Record<string, unknown>;
        const term = typeof r.term === 'string' ? r.term.trim() : '';
        const meaning = typeof r.meaning === 'string' ? r.meaning.trim() : '';
        if (!term) return null;
        return meaning ? { term, meaning } : { term };
      })
      .filter((x): x is TermMeaning => x !== null);
  };

  return {
    id: `ai_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
    word: typeof rec.word === 'string' ? rec.word.trim() : '',
    partOfSpeech: typeof rec.partOfSpeech === 'string' ? rec.partOfSpeech.trim() : '',
    cefrLevel: typeof rec.cefrLevel === 'string' ? rec.cefrLevel.trim().toUpperCase() : 'B2',
    banglaMeaning: typeof rec.banglaMeaning === 'string' ? rec.banglaMeaning.trim() : '',
    exampleSentence: typeof rec.exampleSentence === 'string' ? rec.exampleSentence.trim() : '',
    banglaTranslation:
      typeof rec.banglaTranslation === 'string' ? rec.banglaTranslation.trim() : '',
    synonyms: mapList(rec.synonyms),
    antonyms: mapList(rec.antonyms),
  };
}

export function formatAiStoryWordReviewRaw(items: StoryReviewItem[]): string {
  return items
    .map((item, idx) => {
      const meaningPart = item.meaning ? ` (${item.meaning})` : '';
      const usagePart = item.usage ? `: ${item.usage}` : '';
      return `${idx + 1}. **${item.word}**${meaningPart}${usagePart}`;
    })
    .join('\n');
}

function mapRawStoryReviewItems(rawList: unknown): StoryReviewItem[] {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .map((item, idx): StoryReviewItem | null => {
      if (!item || typeof item !== 'object') return null;
      const rec = item as Record<string, unknown>;
      const word = typeof rec.word === 'string' ? rec.word.trim() : '';
      const meaning = typeof rec.meaning === 'string' ? rec.meaning.trim() : '';
      const usage = typeof rec.usage === 'string' ? rec.usage.trim() : '';
      if (!word) return null;
      return {
        id: `rev_ai_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        word,
        meaning: meaning || undefined,
        usage,
      };
    })
    .filter((x): x is StoryReviewItem => x !== null);
}

export async function generateBatchVocabularyNotes(
  words: Array<string | WordInputSpec>,
  signal?: AbortSignal
): Promise<AiGeneratedLessonBatch> {
  if (words.length !== 10) {
    throw new Error(`Please enter exactly 10 English words (currently ${words.length}).`);
  }

  const token = await getAdminBearerToken();
  const res = await fetchWithTimeout(
    '/api/admin/generate-vocab',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        mode: 'batch',
        words,
      }),
    },
    65_000,
    signal
  );

  const payload = await parseApiResponsePayload(res);

  if (!Array.isArray(payload.entries) || payload.entries.length === 0) {
    const keys = Object.keys(payload).join(', ') || 'none';
    throw new Error(
      payload.error ||
        `Server did not return any generated vocabulary entries (payload keys: ${keys}).`
    );
  }

  if (payload.entries.length !== 10) {
    throw new Error(
      `Expected 10 generated vocabulary entries, but received ${payload.entries.length}.`
    );
  }

  const entries = payload.entries.map((entry, idx) => mapRawEntryToAiItem(entry, idx));
  const story = typeof payload.story === 'string' ? payload.story.trim() : '';
  const banglaSummary =
    typeof payload.banglaSummary === 'string' ? payload.banglaSummary.trim() : '';
  const storyWordReview = mapRawStoryReviewItems(payload.storyWordReview);
  const storyWordReviewRaw = formatAiStoryWordReviewRaw(storyWordReview);

  if (!story) {
    throw new Error('Server response is missing the generated English story.');
  }
  if (!banglaSummary) {
    throw new Error('Server response is missing the generated বাংলা সারাংশ.');
  }
  if (storyWordReview.length === 0) {
    throw new Error('Server response is missing the generated Story Word Review.');
  }

  return {
    model: payload.model || 'AI',
    entries,
    story,
    banglaSummary,
    storyWordReview,
    storyWordReviewRaw,
  };
}

export async function regenerateSingleVocabularyNote(
  word: string | WordInputSpec,
  signal?: AbortSignal
): Promise<{ model: string; entry: AiGeneratedVocabItem }> {
  const wordText = typeof word === 'string' ? word.trim() : word.word.trim();
  if (!wordText) {
    throw new Error('Enter an English word before regenerating.');
  }

  const token = await getAdminBearerToken();
  const res = await fetchWithTimeout(
    '/api/admin/generate-vocab',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        mode: 'single',
        words: [word],
      }),
    },
    30_000,
    signal
  );

  const payload = await parseApiResponsePayload(res);

  if (!Array.isArray(payload.entries) || !payload.entries[0]) {
    throw new Error(payload.error || 'Server did not return a vocabulary entry.');
  }

  return {
    model: payload.model || 'AI',
    entry: mapRawEntryToAiItem(payload.entries[0], 0),
  };
}
