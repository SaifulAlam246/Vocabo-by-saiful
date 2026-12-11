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

export type PracticeModeInput =
  | 'bn-to-en'
  | 'fill-blank'
  | 'sentence-completion'
  | 'make-your-own';

export interface PracticeEvaluationRequestPayload {
  practiceType: PracticeModeInput;
  structureTitle: string;
  formula: string;
  banglaMeaning: string;
  promptEnglish: string;
  promptBangla: string;
  expectedAnswer: string;
  acceptedAnswers: string[];
  userAnswer: string;
}

export interface PracticeEvaluationApiResponse {
  isCorrect: boolean;
  feedbackBangla: string;
  explanationBangla: string;
  correctedExample?: string;
}

const ALLOWED_PRACTICE_TYPES = new Set<PracticeModeInput>([
  'bn-to-en',
  'fill-blank',
  'sentence-completion',
  'make-your-own',
]);

// Protect public learner endpoint from abusive burst traffic (45 checks / min / IP)
const practiceRateLimiter = new SlidingWindowRateLimiter(45, 60_000);

function cleanField(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export function validatePracticeEvaluationInput(
  rawBody: unknown
): { ok: true; payload: PracticeEvaluationRequestPayload } | { ok: false; error: string } {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const rec = rawBody as Record<string, unknown>;
  const practiceTypeRaw = cleanField(rec.practiceType, 40).toLowerCase() as PracticeModeInput;
  if (!ALLOWED_PRACTICE_TYPES.has(practiceTypeRaw)) {
    return { ok: false, error: 'Invalid practiceType.' };
  }

  const structureTitle = cleanField(rec.structureTitle, 180);
  const formula = cleanField(rec.formula, 240);
  const banglaMeaning = cleanField(rec.banglaMeaning, 240);
  const promptEnglish = cleanField(rec.promptEnglish, 400);
  const promptBangla = cleanField(rec.promptBangla, 400);
  const expectedAnswer = cleanField(rec.expectedAnswer, 400);
  const userAnswer = cleanField(rec.userAnswer, 400);

  if (!structureTitle || !userAnswer) {
    return {
      ok: false,
      error: 'Both structureTitle and userAnswer are required.',
    };
  }

  if (/[\u0980-\u09FF]/.test(userAnswer)) {
    return {
      ok: false,
      error: 'অনুগ্রহ করে ইংরেজি অক্ষরে উত্তর লিখুন।',
    };
  }

  const acceptedAnswers = Array.isArray(rec.acceptedAnswers)
    ? rec.acceptedAnswers
        .slice(0, 12)
        .map((a) => cleanField(a, 300))
        .filter(Boolean)
    : [];

  return {
    ok: true,
    payload: {
      practiceType: practiceTypeRaw,
      structureTitle,
      formula,
      banglaMeaning,
      promptEnglish,
      promptBangla,
      expectedAnswer,
      acceptedAnswers,
      userAnswer,
    },
  };
}

export function buildPracticeEvaluationPrompt(
  input: PracticeEvaluationRequestPayload
): string {
  return [
    'Evaluate the following English learner practice answer.',
    '',
    `Practice Type: ${input.practiceType}`,
    `Target Structure Pattern: ${input.structureTitle}`,
    input.formula ? `Formula: ${input.formula}` : '',
    input.banglaMeaning ? `Structure Bangla Meaning: ${input.banglaMeaning}` : '',
    input.promptEnglish ? `English Prompt: ${input.promptEnglish}` : '',
    input.promptBangla ? `Bangla Prompt / Meaning to Convey: ${input.promptBangla}` : '',
    input.expectedAnswer ? `Reference Model Answer: ${input.expectedAnswer}` : '',
    input.acceptedAnswers.length > 0
      ? `Additional Sample Answers: ${input.acceptedAnswers.join(' | ')}`
      : '',
    `Learner's Answer: ${input.userAnswer}`,
    '',
    'Evaluation Rules (strictly enforce ALL 4 criteria):',
    '1. Grammatical correctness: Is the English sentence grammatically correct (tense, subject-verb agreement, articles, verb form after "to", prepositions, spelling)?',
    '2. Semantic equivalence / Meaning fidelity:',
    '   - For "bn-to-en": Does the learner\'s English answer accurately convey the EXACT meaning of the Bangla prompt? Accept natural word order variations (e.g. "Every day, I want to..." vs "... every day"), valid synonyms ("daily", "one new"), contractions ("I\'d", "don\'t"), and small punctuation/capitalization differences. Reject answers that change the meaning, omit key ideas, or only share a couple of similar words.',
    '   - For "fill-blank": Does the answer grammatically and meaningfully fill the blank (either the blank words alone OR the full completed sentence)?',
    '   - For "sentence-completion": Does the learner\'s completion (either tail phrase or full completed sentence) form a natural, grammatical sentence that preserves the target structure?',
    '   - For "make-your-own": Did the learner write a complete, natural English sentence that genuinely demonstrates the target structure and matches the topic in promptBangla/promptEnglish?',
    '3. Target structure usage: Does the learner appropriately use the target sentence structure (or a directly taught equivalent form listed in the formula)?',
    '4. Bangla feedback quality:',
    '   - feedbackBangla: Warm, clear 1-sentence Bangla feedback explaining why the answer is accepted OR exactly what grammar/meaning mistake needs fixing.',
    '   - explanationBangla: Helpful concise Bangla grammar/meaning explanation (mentioning the exact error and fix if wrong, or reinforcing why it is good if right).',
    '   - correctedExample: If incorrect, provide a clean corrected English sentence; if correct, leave empty or echo the clean polished sentence.',
  ]
    .filter(Boolean)
    .join('\n');
}

const PRACTICE_EVALUATION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    isCorrect: {
      type: Type.BOOLEAN,
      description: 'True only if grammatically correct, uses the target structure, and preserves the intended meaning.',
    },
    feedbackBangla: {
      type: Type.STRING,
      description: 'Concise, learner-friendly feedback in Bangla.',
    },
    explanationBangla: {
      type: Type.STRING,
      description: 'Clear Bangla explanation of grammar or meaning accuracy.',
    },
    correctedExample: {
      type: Type.STRING,
      description: 'Corrected English sentence if wrong, or empty string if correct.',
    },
  },
  required: ['isCorrect', 'feedbackBangla', 'explanationBangla'],
};

export function normalizeEvaluationModelOutput(
  raw: unknown,
  fallbackExpected: string
): PracticeEvaluationApiResponse {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw Object.assign(new Error('AI evaluator returned an invalid response shape.'), {
      statusCode: 502,
    });
  }
  const rec = raw as Record<string, unknown>;
  if (typeof rec.isCorrect !== 'boolean') {
    throw Object.assign(new Error('AI evaluator response is missing boolean isCorrect.'), {
      statusCode: 502,
    });
  }

  const isCorrect = rec.isCorrect;
  const feedbackBangla =
    typeof rec.feedbackBangla === 'string' && rec.feedbackBangla.trim()
      ? rec.feedbackBangla.trim()
      : isCorrect
        ? 'দারুণ! আপনার বাক্যটি ব্যাকরণ ও অর্থ উভয় দিক থেকেই সঠিক হয়েছে।'
        : 'বাক্যটির অর্থ বা ব্যাকরণে একটু পরিবর্তন প্রয়োজন। নিচের ব্যাখ্যাটি দেখে আবার চেষ্টা করুন।';
  const explanationBangla =
    typeof rec.explanationBangla === 'string' && rec.explanationBangla.trim()
      ? rec.explanationBangla.trim()
      : isCorrect
        ? 'আপনি লক্ষ্য করা গঠনটি সঠিকভাবে ব্যবহার করেছেন।'
        : 'সঠিক verb-এর রূপ ও অর্থ মিলিয়ে আবার চেষ্টা করুন।';
  const correctedExample =
    typeof rec.correctedExample === 'string' && rec.correctedExample.trim()
      ? rec.correctedExample.trim()
      : !isCorrect
        ? fallbackExpected
        : undefined;

  return {
    isCorrect,
    feedbackBangla,
    explanationBangla,
    ...(correctedExample ? { correctedExample } : {}),
  };
}

async function evaluateAnswerWithGemini(
  input: PracticeEvaluationRequestPayload
): Promise<PracticeEvaluationApiResponse> {
  const response = await callGeminiWithTimeoutAndRetry(
    {
      model: GEMINI_MODEL,
      contents: buildPracticeEvaluationPrompt(input),
      config: {
        systemInstruction:
          "You are a fair, accurate English-to-Bangla spoken grammar evaluator for Saiful's Vocab. Accept grammatically correct English answers with the same meaning even when phrased differently from the reference model answer. Never accept ungrammatical sentences or sentences whose meaning differs from the prompt.",
        responseMimeType: 'application/json',
        responseSchema: PRACTICE_EVALUATION_SCHEMA,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    },
    {
      timeoutMs: 18_000,
      maxRetries: 1,
      operationName: 'Sentence answer evaluation',
    }
  );

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw Object.assign(new Error('AI evaluator returned an empty response.'), {
      statusCode: 502,
    });
  }

  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(cleaned);
  } catch {
    throw Object.assign(new Error('AI evaluator returned malformed JSON.'), {
      statusCode: 502,
    });
  }

  return normalizeEvaluationModelOutput(parsedRaw, input.expectedAnswer);
}

export async function handlePracticeEvaluateRequest(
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
    const rate = practiceRateLimiter.check(`${authCheck.userId}:${clientIp}`);
    if (!rate.allowed) {
      res.setHeader?.('Retry-After', String(rate.retryAfterSeconds));
      res.status(429).json(
        buildApiErrorBody(
          `Too many practice checks. Please wait ${rate.retryAfterSeconds} seconds before trying again.`,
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

    const validation = validatePracticeEvaluationInput(rawBody);
    if (!validation.ok) {
      res.status(400).json(buildApiErrorBody(validation.error, { code: 'VALIDATION_ERROR' }));
      return;
    }

    const result = await evaluateAnswerWithGemini(validation.payload);
    res.status(200).json({
      success: true,
      model: GEMINI_MODEL,
      ...result,
    });
  } catch (err) {
    const statusCode = extractStatusCode(err, 500);
    const message = extractErrorMessage(err, 'Failed to evaluate sentence answer.');
    res.status(statusCode).json(
      buildApiErrorBody(message, {
        code: statusCode === 504 ? 'UPSTREAM_TIMEOUT' : 'EVALUATION_FAILED',
      })
    );
  }
}
