import { ThinkingLevel, Type } from '@google/genai';
import {
  buildApiErrorBody,
  callGeminiWithTimeoutAndRetry,
  extractErrorMessage,
  extractStatusCode,
  GEMINI_MODEL,
  getClientIp,
  SlidingWindowRateLimiter,
  verifyAuthenticatedUserFromBearerToken,
  type MinimalRequest,
  type MinimalResponse,
} from './serverAuth.js';

export type PracticeCategoryInput = 'vocabulary' | 'sentence-structures' | 'mixed';
export type PracticeDifficultyInput = 'easy' | 'medium' | 'hard';
export type PracticeInputModeOutput = 'multiple-choice' | 'text-input';

export type PracticeExerciseTypeOutput =
  | 'vocab-bn-to-en'
  | 'vocab-en-to-bn'
  | 'vocab-fill-blank'
  | 'vocab-choose-word'
  | 'vocab-synonym-antonym'
  | 'vocab-complete-sentence'
  | 'vocab-create-sentence'
  | 'struct-bn-to-en'
  | 'struct-fill-blank'
  | 'struct-complete-sentence'
  | 'struct-correct-mistake'
  | 'struct-create-sentence'
  | 'struct-identify-structure';

export interface WordContextInput {
  id: string;
  word: string;
  partOfSpeech?: string;
  cefrLevel?: string;
  banglaMeaning: string;
  exampleSentence: string;
  banglaTranslation?: string;
  synonyms: string[];
  antonyms: string[];
  lessonId?: string;
  lessonCode?: string;
  isWeak?: boolean;
}

export interface StructureContextInput {
  id: string;
  title: string;
  banglaMeaning: string;
  explanationBangla: string;
  formula: string;
  difficulty: string;
  categoryName?: string;
  examples: Array<{ english: string; bangla: string }>;
  commonMistakes: Array<{ incorrect: string; correct: string }>;
  isWeak?: boolean;
}

export interface PracticeGenerateRequestPayload {
  category: PracticeCategoryInput;
  questionCount: 5 | 10 | 15 | 20;
  difficulty: PracticeDifficultyInput;
  words: WordContextInput[];
  structures: StructureContextInput[];
}

export interface GeneratedPracticeQuestionItem {
  id: string;
  domain: 'vocabulary' | 'sentence-structures';
  exerciseType: PracticeExerciseTypeOutput;
  inputMode: PracticeInputModeOutput;
  difficulty: PracticeDifficultyInput;
  sourceId: string;
  sourceLabel: string;
  sourceMeta: string;
  lessonId?: string;
  lessonCode?: string;
  promptTitle: string;
  promptEnglish: string;
  promptBangla: string;
  hintBangla: string;
  options?: string[];
  expectedAnswer: string;
  acceptedAnswers: string[];
  explanationBangla: string;
  audioText?: string;
}

const ALLOWED_CATEGORIES = new Set<PracticeCategoryInput>([
  'vocabulary',
  'sentence-structures',
  'mixed',
]);
const ALLOWED_COUNTS = new Set<number>([5, 10, 15, 20]);
const ALLOWED_DIFFICULTIES = new Set<PracticeDifficultyInput>(['easy', 'medium', 'hard']);

const VOCAB_TYPES = new Set<PracticeExerciseTypeOutput>([
  'vocab-bn-to-en',
  'vocab-en-to-bn',
  'vocab-fill-blank',
  'vocab-choose-word',
  'vocab-synonym-antonym',
  'vocab-complete-sentence',
  'vocab-create-sentence',
]);

const STRUCTURE_TYPES = new Set<PracticeExerciseTypeOutput>([
  'struct-bn-to-en',
  'struct-fill-blank',
  'struct-complete-sentence',
  'struct-correct-mistake',
  'struct-create-sentence',
  'struct-identify-structure',
]);

// 20 generation requests / minute / IP to protect AI quota while allowing smooth study
const generateRateLimiter = new SlidingWindowRateLimiter(20, 60_000);

function cleanString(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export function validatePracticeGenerateInput(
  rawBody: unknown
): { ok: true; payload: PracticeGenerateRequestPayload } | { ok: false; error: string } {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const rec = rawBody as Record<string, unknown>;
  const category = cleanString(rec.category, 40).toLowerCase() as PracticeCategoryInput;
  if (!ALLOWED_CATEGORIES.has(category)) {
    return { ok: false, error: 'Invalid practice category.' };
  }

  const questionCountNum = Number(rec.questionCount);
  if (!ALLOWED_COUNTS.has(questionCountNum)) {
    return { ok: false, error: 'Question count must be 5, 10, 15, or 20.' };
  }
  const questionCount = questionCountNum as 5 | 10 | 15 | 20;

  const difficulty = cleanString(rec.difficulty, 20).toLowerCase() as PracticeDifficultyInput;
  if (!ALLOWED_DIFFICULTIES.has(difficulty)) {
    return { ok: false, error: 'Difficulty must be easy, medium, or hard.' };
  }

  const words: WordContextInput[] = [];
  if (Array.isArray(rec.words)) {
    for (const item of rec.words.slice(0, 60)) {
      if (!item || typeof item !== 'object') continue;
      const w = item as Record<string, unknown>;
      const id = cleanString(w.id, 100);
      const word = cleanString(w.word, 80);
      const banglaMeaning = cleanString(w.banglaMeaning, 200);
      if (!id || !word || !banglaMeaning) continue;
      words.push({
        id,
        word,
        partOfSpeech: cleanString(w.partOfSpeech, 40) || undefined,
        cefrLevel: cleanString(w.cefrLevel, 16) || undefined,
        banglaMeaning,
        exampleSentence: cleanString(w.exampleSentence, 260),
        banglaTranslation: cleanString(w.banglaTranslation, 260) || undefined,
        synonyms: Array.isArray(w.synonyms)
          ? w.synonyms.slice(0, 5).map((s) => cleanString(s, 60)).filter(Boolean)
          : [],
        antonyms: Array.isArray(w.antonyms)
          ? w.antonyms.slice(0, 4).map((a) => cleanString(a, 60)).filter(Boolean)
          : [],
        lessonId: cleanString(w.lessonId, 100) || undefined,
        lessonCode: cleanString(w.lessonCode, 30) || undefined,
        isWeak: Boolean(w.isWeak),
      });
    }
  }

  const structures: StructureContextInput[] = [];
  if (Array.isArray(rec.structures)) {
    for (const item of rec.structures.slice(0, 30)) {
      if (!item || typeof item !== 'object') continue;
      const s = item as Record<string, unknown>;
      const id = cleanString(s.id, 100);
      const title = cleanString(s.title, 160);
      const banglaMeaning = cleanString(s.banglaMeaning, 220);
      if (!id || !title) continue;
      structures.push({
        id,
        title,
        banglaMeaning,
        explanationBangla: cleanString(s.explanationBangla, 320),
        formula: cleanString(s.formula, 200),
        difficulty: cleanString(s.difficulty, 20) || 'beginner',
        categoryName: cleanString(s.categoryName, 80) || undefined,
        examples: Array.isArray(s.examples)
          ? s.examples
              .slice(0, 3)
              .map((ex) => {
                const e = (ex && typeof ex === 'object' ? ex : {}) as Record<string, unknown>;
                return {
                  english: cleanString(e.english, 220),
                  bangla: cleanString(e.bangla, 220),
                };
              })
              .filter((ex) => ex.english)
          : [],
        commonMistakes: Array.isArray(s.commonMistakes)
          ? s.commonMistakes
              .slice(0, 2)
              .map((m) => {
                const cm = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>;
                return {
                  incorrect: cleanString(cm.incorrect, 200),
                  correct: cleanString(cm.correct, 200),
                };
              })
              .filter((cm) => cm.incorrect && cm.correct)
          : [],
        isWeak: Boolean(s.isWeak),
      });
    }
  }

  if (category === 'vocabulary' && words.length === 0) {
    return {
      ok: false,
      error: 'Select at least one published vocabulary lesson before starting Vocabulary Practice.',
    };
  }
  if (category === 'sentence-structures' && structures.length === 0) {
    return {
      ok: false,
      error:
        'Select at least one sentence structure category before starting Sentence Structure Practice.',
    };
  }
  if (category === 'mixed' && words.length === 0 && structures.length === 0) {
    return {
      ok: false,
      error: 'No published vocabulary words or sentence structures are available for Mixed Practice.',
    };
  }

  return {
    ok: true,
    payload: {
      category,
      questionCount,
      difficulty,
      words,
      structures,
    },
  };
}

function buildPracticeGenerationPrompt(input: PracticeGenerateRequestPayload): string {
  const adaptiveBuffer = Math.min(4, Math.max(2, Math.floor(input.questionCount / 3)));
  const totalToGenerate = Math.min(24, input.questionCount + adaptiveBuffer);

  const wordLines = input.words.map((w) => {
    const synText = w.synonyms.length > 0 ? ` | syn: ${w.synonyms.join(', ')}` : '';
    const antText = w.antonyms.length > 0 ? ` | ant: ${w.antonyms.join(', ')}` : '';
    const weakFlag = w.isWeak ? ' [WEAK - PRIORITIZE]' : '';
    return `- id="${w.id}" | word="${w.word}" (${w.partOfSpeech || 'word'}, ${w.cefrLevel || 'B1'}) | bn="${w.banglaMeaning}" | ex="${w.exampleSentence}"${synText}${antText}${weakFlag}`;
  });

  const structureLines = input.structures.map((s) => {
    const exText = s.examples[0]?.english ? ` | ex="${s.examples[0].english}"` : '';
    const weakFlag = s.isWeak ? ' [WEAK - PRIORITIZE]' : '';
    return `- id="${s.id}" | pattern="${s.title}" | bn="${s.banglaMeaning}" | formula="${s.formula}"${exText}${weakFlag}`;
  });

  const domainInstructions: string[] = [];
  if (input.category === 'vocabulary' || (input.category === 'mixed' && input.words.length > 0)) {
    domainInstructions.push(
      'Vocabulary Exercise Types (use a balanced variety across the session):',
      '- "vocab-bn-to-en" (inputMode="text-input"): Show Bangla meaning and optional POS/hint; learner types the exact English word.',
      '- "vocab-en-to-bn" (inputMode="multiple-choice"): Show English word; learner chooses the correct Bangla meaning from 4 distinct Bangla options.',
      '- "vocab-fill-blank" (inputMode="multiple-choice" for easy, or "text-input" for medium/hard): Fresh natural English sentence with "______" for the target word.',
      '- "vocab-choose-word" (inputMode="multiple-choice"): Definition or context sentence where learner picks the right vocabulary word out of 4 options.',
      '- "vocab-synonym-antonym" (inputMode="multiple-choice" or "text-input"): Ask for a synonym or antonym of the target word (strictly using synonyms/antonyms in its data or clear level-appropriate equivalents).',
      '- "vocab-complete-sentence" (inputMode="text-input"): Incomplete English sentence prompt ending in "______." asking the learner to finish it meaningfully using the target word.',
      '- "vocab-create-sentence" (inputMode="text-input"): Ask the learner to write a natural original sentence using the target vocabulary word.'
    );
  }
  if (
    input.category === 'sentence-structures' ||
    (input.category === 'mixed' && input.structures.length > 0)
  ) {
    domainInstructions.push(
      'Sentence Structure Exercise Types (use a balanced variety across the session):',
      '- "struct-bn-to-en" (inputMode="text-input"): Give a practical Bangla sentence; learner translates into English using the target structure.',
      '- "struct-fill-blank" (inputMode="text-input"): English sentence with "______" missing the key structural phrase.',
      '- "struct-complete-sentence" (inputMode="text-input"): Sentence stem ending in "______." using the target pattern.',
      '- "struct-correct-mistake" (inputMode="text-input"): Provide a natural-looking English sentence containing ONE realistic grammar mistake related to the structure; learner writes the corrected sentence.',
      '- "struct-create-sentence" (inputMode="text-input"): Ask the learner to create their own sentence using the target pattern on a relatable topic.',
      '- "struct-identify-structure" (inputMode="multiple-choice"): Show a practical English (or Bangla) sentence and 4 structure pattern options; learner identifies the matching structure pattern (or correct sentence matching the structure).'
    );
  }

  return [
    `Generate ${totalToGenerate} interactive English practice exercises for Bangla-speaking learners of Saiful's Vocab.`,
    `Requested Category: ${input.category}`,
    `Primary Questions Needed: ${input.questionCount} (starting difficulty: ${input.difficulty})`,
    `Adaptive Reserve Needed: ${adaptiveBuffer} extra exercises covering adjacent difficulty levels (at least 1 "easy", 1 "medium", and 1 "hard") so the app can adapt smoothly if the learner excels or struggles.`,
    '',
    'STRICT GROUNDING RULE:',
    '- You MUST ONLY generate questions targeting the exact vocabulary words and/or sentence structures listed below.',
    '- NEVER invent words or grammar patterns outside these lists.',
    '- Every exercise MUST carry the exact matching "sourceId" from the lists below.',
    '- Prioritize items marked [WEAK - PRIORITIZE] near the beginning.',
    '- Do NOT repeat the exact same prompt twice.',
    '',
    ...domainInstructions,
    '',
    'Difficulty Calibration:',
    '- easy: Clear clues, multiple-choice recognition, high-frequency short contexts.',
    '- medium: Active recall, fill-in-the-blank, translation, and mistake correction.',
    '- hard: Open sentence completion, original sentence creation, nuanced synonyms/antonyms, and complex pattern transformations.',
    '',
    'Output Field Rules:',
    '- For every multiple-choice item: "options" MUST contain EXACTLY 4 distinct choices, and "expectedAnswer" MUST match one of those 4 options character-for-character.',
    '- For every text-input item: "options" should be an empty array [], and "acceptedAnswers" should include 2-4 valid natural English alternatives.',
    '- Every item MUST include clear, encouraging Bangla "hintBangla" and Bangla "explanationBangla".',
    input.words.length > 0 ? `\nSelected Vocabulary Words:\n${wordLines.join('\n')}` : '',
    input.structures.length > 0
      ? `\nSelected Sentence Structures:\n${structureLines.join('\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

const PRACTICE_GENERATE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    exercises: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          domain: { type: Type.STRING, description: '"vocabulary" or "sentence-structures"' },
          exerciseType: { type: Type.STRING },
          inputMode: { type: Type.STRING, description: '"multiple-choice" or "text-input"' },
          difficulty: { type: Type.STRING, description: '"easy", "medium", or "hard"' },
          sourceId: { type: Type.STRING, description: 'Exact id of the selected word or structure' },
          promptTitle: { type: Type.STRING },
          promptEnglish: { type: Type.STRING },
          promptBangla: { type: Type.STRING },
          hintBangla: { type: Type.STRING },
          options: { type: Type.ARRAY, items: { type: Type.STRING } },
          expectedAnswer: { type: Type.STRING },
          acceptedAnswers: { type: Type.ARRAY, items: { type: Type.STRING } },
          explanationBangla: { type: Type.STRING },
        },
        required: [
          'domain',
          'exerciseType',
          'inputMode',
          'difficulty',
          'sourceId',
          'promptTitle',
          'promptEnglish',
          'promptBangla',
          'hintBangla',
          'expectedAnswer',
          'acceptedAnswers',
          'explanationBangla',
        ],
      },
    },
  },
  required: ['exercises'],
};

export function validateGeneratedPracticePayload(
  raw: unknown,
  input: PracticeGenerateRequestPayload
): {
  primaryQuestions: GeneratedPracticeQuestionItem[];
  adaptiveReserve: GeneratedPracticeQuestionItem[];
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw Object.assign(new Error('AI practice generator returned an invalid JSON object.'), {
      statusCode: 502,
    });
  }

  const rawExercises = (raw as Record<string, unknown>).exercises;
  if (!Array.isArray(rawExercises) || rawExercises.length === 0) {
    throw Object.assign(
      new Error('AI practice generator returned zero exercises. Please try again.'),
      { statusCode: 502 }
    );
  }

  const wordById = new Map(input.words.map((w) => [w.id, w]));
  const wordByLower = new Map(input.words.map((w) => [w.word.trim().toLowerCase(), w]));
  const structById = new Map(input.structures.map((s) => [s.id, s]));
  const structByLower = new Map(input.structures.map((s) => [s.title.trim().toLowerCase(), s]));

  const validated: GeneratedPracticeQuestionItem[] = [];
  const seenPrompts = new Set<string>();

  for (let i = 0; i < rawExercises.length; i++) {
    const item = rawExercises[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;

    const rawType = cleanString(rec.exerciseType, 60).toLowerCase() as PracticeExerciseTypeOutput;
    const isVocabType = VOCAB_TYPES.has(rawType);
    const isStructType = STRUCTURE_TYPES.has(rawType);
    if (!isVocabType && !isStructType) continue;

    if (input.category === 'vocabulary' && !isVocabType) continue;
    if (input.category === 'sentence-structures' && !isStructType) continue;

    const domain: 'vocabulary' | 'sentence-structures' = isVocabType
      ? 'vocabulary'
      : 'sentence-structures';

    const rawSourceId = cleanString(rec.sourceId, 120);
    const promptEnglish = cleanString(rec.promptEnglish, 400);
    const promptBangla = cleanString(rec.promptBangla, 400);
    const promptTitle = cleanString(rec.promptTitle, 180) || 'Practice Question';
    const expectedAnswer = cleanString(rec.expectedAnswer, 320);
    const hintBangla = cleanString(rec.hintBangla, 260);
    const explanationBangla = cleanString(rec.explanationBangla, 420);

    if ((!promptEnglish && !promptBangla) || !expectedAnswer) continue;

    let sourceId = '';
    let sourceLabel = '';
    let sourceMeta = '';
    let lessonId: string | undefined;
    let lessonCode: string | undefined;
    let audioText: string | undefined;

    if (domain === 'vocabulary') {
      const matchedWord =
        wordById.get(rawSourceId) ||
        wordByLower.get(rawSourceId.toLowerCase()) ||
        input.words.find((w) =>
          `${promptEnglish} ${expectedAnswer}`.toLowerCase().includes(w.word.toLowerCase())
        );
      if (!matchedWord) continue;

      sourceId = matchedWord.id;
      sourceLabel = matchedWord.word;
      lessonId = matchedWord.lessonId;
      lessonCode = matchedWord.lessonCode;
      sourceMeta = [
        matchedWord.lessonCode ? `Lesson ${matchedWord.lessonCode}` : '',
        matchedWord.partOfSpeech || '',
        matchedWord.cefrLevel || '',
      ]
        .filter(Boolean)
        .join(' · ');
      audioText =
        rawType === 'vocab-en-to-bn' || rawType === 'vocab-synonym-antonym'
          ? matchedWord.word
          : undefined;
    } else {
      const matchedStruct =
        structById.get(rawSourceId) ||
        structByLower.get(rawSourceId.toLowerCase()) ||
        input.structures.find((s) =>
          `${promptTitle} ${promptEnglish} ${expectedAnswer}`
            .toLowerCase()
            .includes(s.title.toLowerCase().split('+')[0].trim())
        );
      if (!matchedStruct) continue;

      sourceId = matchedStruct.id;
      sourceLabel = matchedStruct.title;
      sourceMeta = matchedStruct.categoryName || 'Sentence Structure';
      audioText =
        rawType === 'struct-identify-structure' && promptEnglish && !promptEnglish.includes('______')
          ? promptEnglish
          : undefined;
    }

    const promptFingerprint = `${rawType}::${sourceId}::${promptEnglish.toLowerCase()}::${promptBangla.toLowerCase()}`;
    if (seenPrompts.has(promptFingerprint)) continue;
    seenPrompts.add(promptFingerprint);

    const rawDiff = cleanString(rec.difficulty, 20).toLowerCase() as PracticeDifficultyInput;
    const difficulty: PracticeDifficultyInput = ALLOWED_DIFFICULTIES.has(rawDiff)
      ? rawDiff
      : input.difficulty;

    const rawMode = cleanString(rec.inputMode, 30).toLowerCase();
    let inputMode: PracticeInputModeOutput =
      rawMode === 'multiple-choice' ? 'multiple-choice' : 'text-input';

    let options: string[] | undefined;
    if (inputMode === 'multiple-choice') {
      const rawOpts = Array.isArray(rec.options)
        ? rec.options.map((o) => cleanString(o, 220)).filter(Boolean)
        : [];
      const uniqueOpts = Array.from(new Set(rawOpts));
      if (!uniqueOpts.some((o) => o.toLowerCase() === expectedAnswer.toLowerCase())) {
        uniqueOpts.unshift(expectedAnswer);
      }
      options = uniqueOpts.slice(0, 4);
      if (options.length < 2) {
        // Cannot render meaningful MCQ without distractors -> degrade safely to text-input
        inputMode = 'text-input';
        options = undefined;
      }
    }

    const acceptedAnswers = Array.isArray(rec.acceptedAnswers)
      ? Array.from(
          new Set(
            rec.acceptedAnswers
              .slice(0, 8)
              .map((a) => cleanString(a, 320))
              .filter(Boolean)
          )
        )
      : [];

    validated.push({
      id: `ps_ai_${Date.now()}_${i + 1}`,
      domain,
      exerciseType: rawType,
      inputMode,
      difficulty,
      sourceId,
      sourceLabel,
      sourceMeta,
      lessonId,
      lessonCode,
      promptTitle,
      promptEnglish,
      promptBangla,
      hintBangla:
        hintBangla ||
        (domain === 'vocabulary'
          ? 'অর্থ ও বাক্যের প্রসঙ্গ দেখে সঠিক উত্তর লিখুন।'
          : 'স্ট্রাকচারের ফর্মুলা অনুসরণ করে বাক্যটি লিখুন।'),
      ...(options ? { options } : {}),
      expectedAnswer,
      acceptedAnswers,
      explanationBangla:
        explanationBangla || 'সঠিক অর্থ ও ব্যাকরণ মিলিয়ে উত্তরটি অনুশীলন করুন।',
      ...(audioText ? { audioText } : {}),
    });
  }

  if (validated.length === 0) {
    throw Object.assign(
      new Error('Generated exercises did not match your selected content. Please try again.'),
      { statusCode: 502 }
    );
  }

  // Order primary questions prioritizing matching starting difficulty & weak items
  const primaryPool: GeneratedPracticeQuestionItem[] = [];
  const reservePool: GeneratedPracticeQuestionItem[] = [];

  for (const q of validated) {
    if (primaryPool.length < input.questionCount && q.difficulty === input.difficulty) {
      primaryPool.push(q);
    } else {
      reservePool.push(q);
    }
  }

  while (primaryPool.length < input.questionCount && reservePool.length > 0) {
    const next = reservePool.shift();
    if (next) primaryPool.push(next);
  }

  return {
    primaryQuestions: primaryPool,
    adaptiveReserve: reservePool,
  };
}

async function generatePracticeWithGemini(input: PracticeGenerateRequestPayload): Promise<{
  primaryQuestions: GeneratedPracticeQuestionItem[];
  adaptiveReserve: GeneratedPracticeQuestionItem[];
}> {
  const response = await callGeminiWithTimeoutAndRetry(
    {
      model: GEMINI_MODEL,
      contents: buildPracticeGenerationPrompt(input),
      config: {
        systemInstruction:
          "You are an expert English-to-Bangla interactive practice coach for Saiful's Vocab. Generate engaging, varied exercises strictly grounded in the learner's provided words and sentence structures, with accurate Bangla meanings and explanations.",
        responseMimeType: 'application/json',
        responseSchema: PRACTICE_GENERATE_SCHEMA,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    },
    {
      timeoutMs: 55_000,
      maxRetries: 1,
      operationName: 'Practice session generation',
    }
  );

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw Object.assign(new Error('Gemini returned an empty practice response. Please try again.'), {
      statusCode: 502,
    });
  }

  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw Object.assign(new Error('AI practice generator returned malformed JSON. Please retry.'), {
      statusCode: 502,
    });
  }

  return validateGeneratedPracticePayload(parsed, input);
}

export async function handlePracticeStudioGenerateRequest(
  req: MinimalRequest,
  res: MinimalResponse,
  options?: {
    verifyUser?: typeof verifyAuthenticatedUserFromBearerToken;
  }
): Promise<void> {
  if (req.method !== 'POST') {
    res.setHeader?.('Allow', 'POST');
    res.status(405).json(
      buildApiErrorBody('Method not allowed. Use POST.', { code: 'METHOD_NOT_ALLOWED' })
    );
    return;
  }

  try {
    const verifyUser = options?.verifyUser ?? verifyAuthenticatedUserFromBearerToken;
    const authCheck = await verifyUser(req.headers);
    if (!authCheck.ok) {
      res.status(authCheck.status).json(
        buildApiErrorBody(authCheck.error, {
          code: authCheck.expired ? 'SESSION_EXPIRED' : 'UNAUTHORIZED',
          expired: Boolean(authCheck.expired),
        })
      );
      return;
    }

    const clientIp = getClientIp(req);
    const rate = generateRateLimiter.check(`${authCheck.userId}:${clientIp}`);
    if (!rate.allowed) {
      res.setHeader?.('Retry-After', String(rate.retryAfterSeconds));
      res.status(429).json(
        buildApiErrorBody(
          `Too many practice generation requests. Please wait ${rate.retryAfterSeconds} seconds.`,
          { code: 'RATE_LIMITED' }
        )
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

    const validation = validatePracticeGenerateInput(rawBody);
    if (!validation.ok) {
      res.status(400).json(buildApiErrorBody(validation.error, { code: 'VALIDATION_ERROR' }));
      return;
    }

    const result = await generatePracticeWithGemini(validation.payload);
    res.status(200).json({
      success: true,
      model: GEMINI_MODEL,
      ...result,
    });
  } catch (err) {
    const statusCode = extractStatusCode(err, 500);
    const message = extractErrorMessage(err, 'Failed to generate AI practice session.');
    res.status(statusCode).json(
      buildApiErrorBody(message, {
        code: statusCode === 504 ? 'UPSTREAM_TIMEOUT' : 'GENERATION_FAILED',
      })
    );
  }
}
