import { ThinkingLevel, Type } from '@google/genai';
import {
  buildApiErrorBody,
  buildSupabaseApiUrl,
  callGeminiWithTimeoutAndRetry,
  cleanEnvValue,
  extractErrorMessage,
  extractStatusCode,
  GEMINI_MODEL,
  normalizeSupabaseOrigin,
  verifyAdminFromBearerToken,
  type MinimalRequest,
  type MinimalResponse,
} from './serverAuth.js';
import {
  buildVocabSenseKey,
  extractCefrTokens,
  normalizePosDescriptorPreservingLevels,
} from './vocabIdentity.js';

export {
  buildSupabaseApiUrl,
  cleanEnvValue,
  normalizeSupabaseOrigin,
  verifyAdminFromBearerToken,
  type MinimalRequest,
  type MinimalResponse,
};

export interface GeneratedTermMeaning {
  term: string;
  meaning: string;
}

export interface GeneratedStoryReviewItem {
  word: string;
  meaning: string;
  usage: string;
}

export interface GeneratedVocabEntry {
  word: string;
  partOfSpeech: string;
  cefrLevel: string;
  banglaMeaning: string;
  exampleSentence: string;
  banglaTranslation: string;
  synonyms: GeneratedTermMeaning[];
  antonyms: GeneratedTermMeaning[];
}

export interface GeneratedLessonBatch {
  entries: GeneratedVocabEntry[];
  story: string;
  banglaSummary: string;
  storyWordReview: GeneratedStoryReviewItem[];
}

const ALLOWED_CEFR = new Set(['A1', 'A2', 'B1', 'B2', 'C1', 'C2']);
const MAX_WORD_LENGTH = 60;

export interface WordInputSpec {
  word: string;
  partOfSpeech?: string;
  cefrLevel?: string;
  senseHint?: string;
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



function normalizePartOfSpeechHint(rawPos: string | undefined): string | undefined {
  if (!rawPos) return undefined;
  const cleaned = rawPos.trim();
  if (!cleaned) return undefined;
  if (/\([^)]+\)/.test(cleaned)) {
    const preserved = normalizePosDescriptorPreservingLevels(cleaned);
    return preserved || undefined;
  }
  const parts = cleaned
    .split(/\s*[,/&]\s*/)
    .map((token) => {
      const key = token.replace(/\.+$/, '').trim().toLowerCase();
      return POS_ABBREV_MAP[key] || token.trim().toLowerCase();
    })
    .filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : undefined;
}

function parseCefrListString(rawCefr: unknown): string | undefined {
  if (typeof rawCefr !== 'string') return undefined;
  const tokens = extractCefrTokens(rawCefr).filter((tok) => ALLOWED_CEFR.has(tok));
  return tokens.length > 0 ? tokens.join(', ') : undefined;
}

export function parseWordSpecFromString(rawText: string): WordInputSpec | null {
  let working = rawText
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
      partOfSpeech = normalizePartOfSpeechHint(parenMatch[2]);
      working = parenMatch[1].replace(/[\s,|/\-–—([\]]+$/, '').trim();
      return;
    }

    const trailRegex = new RegExp(
      `^(.+?)(?:\\s+|(?:\\s*[-–—|/:,]\\s*))(${POS_TOKEN_PATTERN}(?:\\s*[,/&]\\s*${POS_TOKEN_PATTERN})*)\\s*$`,
      'i'
    );
    const trailMatch = working.match(trailRegex);
    if (trailMatch && trailMatch[1].trim()) {
      partOfSpeech = normalizePartOfSpeechHint(trailMatch[2]);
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

export function parseWordInputSpec(raw: unknown): WordInputSpec | null {
  if (typeof raw === 'string') {
    return parseWordSpecFromString(raw);
  }
  if (raw && typeof raw === 'object') {
    const rec = raw as Record<string, unknown>;
    const rawWord = typeof rec.word === 'string' ? rec.word : '';
    const parsedFromWord = parseWordSpecFromString(rawWord);
    if (!parsedFromWord) return null;

    const explicitPos =
      typeof rec.partOfSpeech === 'string'
        ? normalizePartOfSpeechHint(rec.partOfSpeech)
        : undefined;
    const explicitCefr = parseCefrListString(rec.cefrLevel);
    const senseHint =
      typeof rec.senseHint === 'string' && rec.senseHint.trim()
        ? rec.senseHint.trim().slice(0, 80)
        : undefined;

    return {
      word: parsedFromWord.word,
      partOfSpeech: explicitPos || parsedFromWord.partOfSpeech,
      cefrLevel: explicitCefr || parsedFromWord.cefrLevel,
      ...(senseHint ? { senseHint } : {}),
    };
  }
  return null;
}

export function isValidEnglishWordInput(word: string): boolean {
  if (!word || word.length > MAX_WORD_LENGTH) return false;
  // Allow English letters, spaces (phrasal terms), hyphens, apostrophes, slashes, periods, and US/UK markers
  return /^[A-Za-z][A-Za-z\s'\-/.,()]*$/.test(word);
}



function normalizeTermMeaningArray(
  rawList: unknown,
  maxItems: number
): GeneratedTermMeaning[] {
  if (!Array.isArray(rawList)) return [];
  const cleaned: GeneratedTermMeaning[] = [];
  const seen = new Set<string>();

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const term = typeof rec.term === 'string' ? rec.term.trim() : '';
    const meaning = typeof rec.meaning === 'string' ? rec.meaning.trim() : '';
    if (!term || !meaning) continue;
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push({ term, meaning });
    if (cleaned.length >= maxItems) break;
  }

  return cleaned;
}

function validateGeneratedEntry(
  raw: unknown,
  requestedSpec: WordInputSpec
): { entry: GeneratedVocabEntry } | { reason: string } {
  if (!raw || typeof raw !== 'object') {
    return { reason: 'entry was not a JSON object' };
  }
  const rec = raw as Record<string, unknown>;

  const rawWord =
    typeof rec.word === 'string' && rec.word.trim()
      ? rec.word.trim()
      : requestedSpec.word;
  const generatedPos =
    typeof rec.partOfSpeech === 'string' && rec.partOfSpeech.trim()
      ? rec.partOfSpeech.trim()
      : '';
  const requestedHasMergedPos =
    Boolean(requestedSpec.partOfSpeech && /\([^)]+\)/.test(requestedSpec.partOfSpeech));
  const partOfSpeech = requestedHasMergedPos
    ? requestedSpec.partOfSpeech!
    : generatedPos && generatedPos.toLowerCase() !== 'word'
      ? generatedPos
      : requestedSpec.partOfSpeech || 'word';

  const parsedRequestedCefr = parseCefrListString(requestedSpec.cefrLevel);
  const parsedGeneratedCefr = parseCefrListString(rec.cefrLevel);
  const cefrLevel = parsedRequestedCefr || parsedGeneratedCefr || 'B2';

  const banglaMeaning =
    typeof rec.banglaMeaning === 'string' ? rec.banglaMeaning.trim() : '';
  const exampleSentence =
    typeof rec.exampleSentence === 'string' ? rec.exampleSentence.trim() : '';
  const banglaTranslation =
    typeof rec.banglaTranslation === 'string' ? rec.banglaTranslation.trim() : '';

  const synonyms = normalizeTermMeaningArray(rec.synonyms, 5);
  const antonyms = normalizeTermMeaningArray(rec.antonyms, 4);

  if (!banglaMeaning) return { reason: 'missing Bangla meaning' };
  if (!exampleSentence) return { reason: 'missing English example sentence' };
  if (!banglaTranslation) return { reason: 'missing Bangla translation' };
  if (synonyms.length < 1) return { reason: 'missing synonyms with Bangla meanings' };
  if (antonyms.length < 1) return { reason: 'missing antonyms with Bangla meanings' };

  return {
    entry: {
      word: rawWord,
      partOfSpeech,
      cefrLevel,
      banglaMeaning,
      exampleSentence,
      banglaTranslation,
      synonyms,
      antonyms,
    },
  };
}

function normalizeStoryWordReview(
  rawReview: unknown,
  expectedCount: number
): GeneratedStoryReviewItem[] {
  const cleaned: GeneratedStoryReviewItem[] = [];
  if (Array.isArray(rawReview)) {
    for (const item of rawReview) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const word = typeof rec.word === 'string' ? rec.word.trim() : '';
      const meaning = typeof rec.meaning === 'string' ? rec.meaning.trim() : '';
      const usage = typeof rec.usage === 'string' ? rec.usage.trim() : '';
      if (!word || !usage) continue;
      cleaned.push({ word, meaning, usage });
    }
  }

  if (cleaned.length === 0) {
    throw Object.assign(
      new Error('Generated Story Word Review was empty. Please try generating again.'),
      { statusCode: 502 }
    );
  }

  if (cleaned.length < expectedCount) {
    throw Object.assign(
      new Error(
        `Generated Story Word Review only covered ${cleaned.length} of ${expectedCount} vocabulary words. Please try generating again.`
      ),
      { statusCode: 502 }
    );
  }

  return cleaned;
}

function buildVocabPrompt(specs: WordInputSpec[], includeStorySections: boolean): string {
  const numberedList = specs
    .map((spec, idx) => {
      const hints: string[] = [];
      if (spec.partOfSpeech) hints.push(`part of speech: ${spec.partOfSpeech}`);
      if (spec.cefrLevel) hints.push(`CEFR level: ${spec.cefrLevel}`);
      if (spec.senseHint) hints.push(`specific sense: ${spec.senseHint}`);
      return hints.length > 0
        ? `${idx + 1}. ${spec.word} (${hints.join('; ')})`
        : `${idx + 1}. ${spec.word}`;
    })
    .join('\n');

  const lines = [
    `Generate English-to-Bangla vocabulary notes for these ${specs.length} English word(s) in exact order:`,
    numberedList,
    '',
    'For EACH entry in "entries":',
    '- word: clean capitalized headword.',
    '- partOfSpeech: lowercase POS (if multiple POS/CEFR facets are requested, preserve the full merged descriptor cleanly).',
    '- cefrLevel: A1/A2/B1/B2/C1/C2 (preserve all requested CEFR level(s) when specified).',
    '- banglaMeaning: clear, natural everyday Bangla meaning matching the requested POS, CEFR, and distinct sense(s) (cover every listed POS if multiple are given).',
    '- exampleSentence: natural English sentence using the word clearly in its primary requested POS and sense.',
    '- banglaTranslation: idiomatic Bangla translation of exampleSentence.',
    '- synonyms: 3-5 English synonyms/equivalents (non-empty) with concise Bangla meanings.',
    '- antonyms: 2-4 English antonyms/contrasting expressions (non-empty) with concise Bangla meanings.',
  ];

  if (includeStorySections) {
    lines.push(
      '',
      `Story sections using ALL ${specs.length} word(s):`,
      `- story: cohesive short English story (${specs.length <= 4 ? '60-120' : '130-185'} words) using all ${specs.length} target word(s) highlighted with **word**.`,
      '- banglaSummary: natural complete Bangla summary (বাংলা সারাংশ) of the story.',
      `- storyWordReview: ${specs.length} items in order ({word, meaning: concise Bangla meaning, usage: 1-sentence English usage note in the story}).`
    );
  }

  return lines.join('\n');
}

const ENTRY_ITEM_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    word: { type: Type.STRING, description: 'English headword, capitalized cleanly.' },
    partOfSpeech: {
      type: Type.STRING,
      description: 'Part of speech such as noun, verb, adjective, or adverb.',
    },
    cefrLevel: {
      type: Type.STRING,
      description: 'CEFR level: B1, B2, or C1.',
    },
    banglaMeaning: {
      type: Type.STRING,
      description: 'Meaning in simple, clear Bangla.',
    },
    exampleSentence: {
      type: Type.STRING,
      description:
        'Natural English example sentence suitable for everyday, academic, or workplace use.',
    },
    banglaTranslation: {
      type: Type.STRING,
      description: 'Natural Bangla translation of the example sentence.',
    },
    synonyms: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          term: { type: Type.STRING, description: 'English synonym.' },
          meaning: { type: Type.STRING, description: 'Concise Bangla meaning.' },
        },
        required: ['term', 'meaning'],
      },
      description: '3 to 5 synonyms with Bangla meanings.',
    },
    antonyms: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          term: { type: Type.STRING, description: 'English antonym.' },
          meaning: { type: Type.STRING, description: 'Concise Bangla meaning.' },
        },
        required: ['term', 'meaning'],
      },
      description: '2 to 4 antonyms with Bangla meanings.',
    },
  },
  required: [
    'word',
    'partOfSpeech',
    'cefrLevel',
    'banglaMeaning',
    'exampleSentence',
    'banglaTranslation',
    'synonyms',
    'antonyms',
  ],
};

const SINGLE_VOCAB_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    entries: {
      type: Type.ARRAY,
      items: ENTRY_ITEM_SCHEMA,
    },
  },
  required: ['entries'],
};

const FULL_LESSON_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    entries: {
      type: Type.ARRAY,
      items: ENTRY_ITEM_SCHEMA,
    },
    story: {
      type: Type.STRING,
      description:
        'A cohesive, natural English story (130-200 words) incorporating all 10 target vocabulary words bolded with **word**.',
    },
    banglaSummary: {
      type: Type.STRING,
      description: 'Natural Bangla summary (বাংলা সারাংশ) of the story.',
    },
    storyWordReview: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          word: { type: Type.STRING, description: 'Target vocabulary word.' },
          meaning: { type: Type.STRING, description: 'Concise Bangla meaning.' },
          usage: {
            type: Type.STRING,
            description: 'Explanation of how the word is used in the story.',
          },
        },
        required: ['word', 'meaning', 'usage'],
      },
      description: '10 review explanations showing how each word is used in the story.',
    },
  },
  required: ['entries', 'story', 'banglaSummary', 'storyWordReview'],
};

export async function generateVocabWithGemini(
  specs: WordInputSpec[],
  includeStorySections: boolean,
  options?: { maxRetries?: number }
): Promise<GeneratedLessonBatch> {
  const response = await callGeminiWithTimeoutAndRetry(
    {
      model: GEMINI_MODEL,
      contents: buildVocabPrompt(specs, includeStorySections),
      config: {
        systemInstruction:
          "You are an expert English-Bangla lexicographer for Saiful's Vocab. Return concise, accurate valid JSON matching the schema.",
        responseMimeType: 'application/json',
        responseSchema: includeStorySections
          ? FULL_LESSON_RESPONSE_SCHEMA
          : SINGLE_VOCAB_RESPONSE_SCHEMA,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    },
    {
      timeoutMs: includeStorySections ? 55_000 : 25_000,
      maxRetries: options?.maxRetries ?? 1,
      retryOnRateLimitOrOverload: false,
      operationName: 'Vocabulary generation',
    }
  );

  const finishReason = response.candidates?.[0]?.finishReason;
  const blockReason = response.promptFeedback?.blockReason;
  const rawText = (response.text ?? '').trim();

  if (!rawText) {
    const reasonDetail = blockReason
      ? `blocked (${blockReason})`
      : finishReason
        ? `finish reason: ${finishReason}`
        : 'empty model output';
    throw Object.assign(
      new Error(`Gemini returned an empty response (${reasonDetail}). Please try generating again.`),
      { statusCode: 502 }
    );
  }

  const cleanedJsonText = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsed: {
    entries?: unknown[];
    story?: unknown;
    banglaSummary?: unknown;
    storyWordReview?: unknown;
  };
  try {
    const parsedRaw = JSON.parse(cleanedJsonText) as unknown;
    if (Array.isArray(parsedRaw)) {
      parsed = { entries: parsedRaw };
    } else if (parsedRaw && typeof parsedRaw === 'object') {
      parsed = parsedRaw as {
        entries?: unknown[];
        story?: unknown;
        banglaSummary?: unknown;
        storyWordReview?: unknown;
      };
    } else {
      throw new Error('Unexpected JSON root type.');
    }
  } catch {
    if (String(finishReason).toUpperCase() === 'MAX_TOKENS') {
      throw Object.assign(
        new Error(
          'Gemini response was truncated before finishing JSON (MAX_TOKENS). Please try generating again.'
        ),
        { statusCode: 502 }
      );
    }
    throw Object.assign(
      new Error(
        `Gemini returned malformed JSON${finishReason ? ` (${finishReason})` : ''}. Please try generating again.`
      ),
      { statusCode: 502 }
    );
  }

  if (!Array.isArray(parsed.entries) || parsed.entries.length === 0) {
    const receivedKeys = Object.keys(parsed).join(', ') || 'none';
    throw Object.assign(
      new Error(
        `Gemini response did not return any vocabulary entries (received keys: ${receivedKeys}${
          finishReason ? `, finish reason: ${finishReason}` : ''
        }). Please try generating again.`
      ),
      { statusCode: 502 }
    );
  }

  if (parsed.entries.length !== specs.length) {
    throw Object.assign(
      new Error(
        `Expected ${specs.length} generated vocabulary entries, but received ${parsed.entries.length}. Please try generating again.`
      ),
      { statusCode: 502 }
    );
  }

  const validated: GeneratedVocabEntry[] = [];
  for (let i = 0; i < specs.length; i++) {
    const validation = validateGeneratedEntry(parsed.entries[i], specs[i]);
    if ('reason' in validation) {
      throw Object.assign(
        new Error(
          `Generated entry #${i + 1} ("${specs[i].word}") was incomplete (${validation.reason}). Please try generating again.`
        ),
        { statusCode: 502 }
      );
    }
    validated.push(validation.entry);
  }

  const story = typeof parsed.story === 'string' ? parsed.story.trim() : '';
  const banglaSummary =
    typeof parsed.banglaSummary === 'string' ? parsed.banglaSummary.trim() : '';

  if (includeStorySections) {
    if (!story) {
      throw Object.assign(
        new Error('Generated English story was empty. Please try generating again.'),
        { statusCode: 502 }
      );
    }
    if (!banglaSummary) {
      throw Object.assign(
        new Error('Generated বাংলা সারাংশ (Bangla summary) was empty. Please try generating again.'),
        { statusCode: 502 }
      );
    }
  }

  const storyWordReview = includeStorySections
    ? normalizeStoryWordReview(parsed.storyWordReview, validated.length)
    : [];

  return {
    entries: validated,
    story,
    banglaSummary,
    storyWordReview,
  };
}

export async function handleGenerateVocabRequest(
  req: MinimalRequest,
  res: MinimalResponse
): Promise<void> {
  if (req.method !== 'POST') {
    res.setHeader?.('Allow', 'POST');
    res.status(405).json(
      buildApiErrorBody('Method not allowed. Use POST.', { code: 'METHOD_NOT_ALLOWED' })
    );
    return;
  }

  try {
    const authCheck = await verifyAdminFromBearerToken(req.headers);
    if (!authCheck.ok) {
      res.status(authCheck.status).json(
        buildApiErrorBody(authCheck.error, {
          code: authCheck.status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN',
        })
      );
      return;
    }

    let rawBody: unknown = req.body;
    if (typeof rawBody === 'string') {
      try {
        rawBody = JSON.parse(rawBody);
      } catch {
        res.status(400).json(
          buildApiErrorBody('Invalid JSON request body.', { code: 'INVALID_JSON' })
        );
        return;
      }
    }

    const body = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as {
      mode?: unknown;
      words?: unknown;
    };

    const mode = body.mode === 'single' ? 'single' : 'batch';
    if (!Array.isArray(body.words)) {
      res.status(400).json(
        buildApiErrorBody('Request must include a "words" array.', { code: 'VALIDATION_ERROR' })
      );
      return;
    }

    const parsedSpecs = body.words
      .map(parseWordInputSpec)
      .filter((spec): spec is WordInputSpec => Boolean(spec && spec.word));

    if (mode === 'batch' && parsedSpecs.length !== 10) {
      res.status(400).json(
        buildApiErrorBody(
          `Please provide exactly 10 English words (received ${parsedSpecs.length}).`,
          { code: 'VALIDATION_ERROR' }
        )
      );
      return;
    }

    if (mode === 'single' && parsedSpecs.length !== 1) {
      res.status(400).json(
        buildApiErrorBody('Single regeneration requires exactly 1 English word.', {
          code: 'VALIDATION_ERROR',
        })
      );
      return;
    }

    for (const spec of parsedSpecs) {
      if (!isValidEnglishWordInput(spec.word)) {
        res.status(400).json(
          buildApiErrorBody(
            `Invalid English word "${spec.word}". Use English letters only (max ${MAX_WORD_LENGTH} characters).`,
            { code: 'VALIDATION_ERROR' }
          )
        );
        return;
      }
    }

    if (mode === 'batch') {
      const seen = new Set<string>();
      for (const spec of parsedSpecs) {
        const key = buildVocabSenseKey(spec);
        if (seen.has(key)) {
          res.status(400).json(
            buildApiErrorBody(
              `Duplicate word entry "${spec.word}" found in your 10-word list. Provide 10 distinct entries.`,
              { code: 'VALIDATION_ERROR' }
            )
          );
          return;
        }
        seen.add(key);
      }
    }

    const generated = await generateVocabWithGemini(parsedSpecs, mode === 'batch');
    res.status(200).json({
      success: true,
      model: GEMINI_MODEL,
      entries: generated.entries,
      ...(mode === 'batch'
        ? {
            story: generated.story,
            banglaSummary: generated.banglaSummary,
            storyWordReview: generated.storyWordReview,
          }
        : {}),
    });
  } catch (err) {
    const statusCode = extractStatusCode(err, 500);
    const message = extractErrorMessage(err, 'Failed to generate vocabulary notes.');
    res.status(statusCode).json(
      buildApiErrorBody(message, {
        code: statusCode === 504 ? 'UPSTREAM_TIMEOUT' : 'GENERATION_FAILED',
      })
    );
  }
}
