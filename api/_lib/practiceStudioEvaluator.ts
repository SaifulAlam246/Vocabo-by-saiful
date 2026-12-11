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
import type { PracticeExerciseTypeOutput } from './practiceStudioGenerator.js';

export interface PracticeStudioEvalRequestPayload {
  domain: 'vocabulary' | 'sentence-structures';
  exerciseType: PracticeExerciseTypeOutput;
  sourceLabel: string;
  promptTitle: string;
  promptEnglish: string;
  promptBangla: string;
  expectedAnswer: string;
  acceptedAnswers: string[];
  explanationBangla: string;
  userAnswer: string;
}

export interface PracticeStudioEvalApiResponse {
  isCorrect: boolean;
  feedbackBangla: string;
  explanationBangla: string;
  correctedExample?: string;
}

const VALID_EXERCISE_TYPES = new Set<PracticeExerciseTypeOutput>([
  'vocab-bn-to-en',
  'vocab-en-to-bn',
  'vocab-fill-blank',
  'vocab-choose-word',
  'vocab-synonym-antonym',
  'vocab-complete-sentence',
  'vocab-create-sentence',
  'struct-bn-to-en',
  'struct-fill-blank',
  'struct-complete-sentence',
  'struct-correct-mistake',
  'struct-create-sentence',
  'struct-identify-structure',
]);

const evalRateLimiter = new SlidingWindowRateLimiter(60, 60_000);

function cleanField(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export function validatePracticeStudioEvalInput(
  rawBody: unknown
): { ok: true; payload: PracticeStudioEvalRequestPayload } | { ok: false; error: string } {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const rec = rawBody as Record<string, unknown>;
  const domainRaw = cleanField(rec.domain, 40).toLowerCase();
  if (domainRaw !== 'vocabulary' && domainRaw !== 'sentence-structures') {
    return { ok: false, error: 'Invalid domain. Must be vocabulary or sentence-structures.' };
  }

  const exerciseType = cleanField(rec.exerciseType, 60).toLowerCase() as PracticeExerciseTypeOutput;
  if (!VALID_EXERCISE_TYPES.has(exerciseType)) {
    return { ok: false, error: 'Invalid exerciseType.' };
  }

  const sourceLabel = cleanField(rec.sourceLabel, 180);
  const promptTitle = cleanField(rec.promptTitle, 200);
  const promptEnglish = cleanField(rec.promptEnglish, 400);
  const promptBangla = cleanField(rec.promptBangla, 400);
  const expectedAnswer = cleanField(rec.expectedAnswer, 400);
  const explanationBangla = cleanField(rec.explanationBangla, 400);
  const userAnswer = cleanField(rec.userAnswer, 400);

  if (!sourceLabel || !userAnswer) {
    return { ok: false, error: 'Both sourceLabel and userAnswer are required.' };
  }

  if (exerciseType !== 'vocab-en-to-bn' && /[\u0980-\u09FF]/.test(userAnswer)) {
    return { ok: false, error: 'অনুগ্রহ করে ইংরেজি অক্ষরে উত্তর লিখুন।' };
  }

  const acceptedAnswers = Array.isArray(rec.acceptedAnswers)
    ? rec.acceptedAnswers.slice(0, 10).map((a) => cleanField(a, 300)).filter(Boolean)
    : [];

  return {
    ok: true,
    payload: {
      domain: domainRaw,
      exerciseType,
      sourceLabel,
      promptTitle,
      promptEnglish,
      promptBangla,
      expectedAnswer,
      acceptedAnswers,
      explanationBangla,
      userAnswer,
    },
  };
}

function buildEvalPrompt(input: PracticeStudioEvalRequestPayload): string {
  return [
    'Evaluate the following English learner response in Practice Studio.',
    '',
    `Domain: ${input.domain}`,
    `Exercise Type: ${input.exerciseType}`,
    `Target Word or Pattern: ${input.sourceLabel}`,
    input.promptTitle ? `Instruction: ${input.promptTitle}` : '',
    input.promptEnglish ? `English Prompt: ${input.promptEnglish}` : '',
    input.promptBangla ? `Bangla Prompt / Meaning: ${input.promptBangla}` : '',
    input.expectedAnswer ? `Reference Model Answer: ${input.expectedAnswer}` : '',
    input.acceptedAnswers.length > 0
      ? `Additional Accepted Answers: ${input.acceptedAnswers.join(' | ')}`
      : '',
    `Learner Answer: ${input.userAnswer}`,
    '',
    'Strict Fair Evaluation Rules:',
    '1. Accept grammatically correct answers with equivalent meaning — NEVER reject a valid natural English sentence just because its phrasing or word order differs from the reference model answer.',
    '2. Ignore capitalization, extra spaces, contractions ("I\'m" vs "I am"), and trailing punctuation differences.',
    '3. For "vocab-bn-to-en", "vocab-fill-blank", and "vocab-synonym-antonym": accept valid grammatical inflections or natural synonyms only if they fit the sentence cleanly; reject wrong-meaning words or severe spelling mistakes that form a different word.',
    '4. For "vocab-create-sentence" and "vocab-complete-sentence": check that the sentence is natural, grammatical, and genuinely uses the target vocabulary word.',
    '5. For "struct-bn-to-en", "struct-fill-blank", "struct-complete-sentence", "struct-correct-mistake", and "struct-create-sentence": check both grammatical correctness AND use of the target pattern; for "struct-correct-mistake", verify the learner actually fixed the mistake.',
    '6. Output warm, clear Bangla feedback ("feedbackBangla") and concise Bangla grammar/meaning explanation ("explanationBangla"). If wrong, include a clean corrected English sentence in "correctedExample".',
  ]
    .filter(Boolean)
    .join('\n');
}

const PRACTICE_EVAL_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    isCorrect: { type: Type.BOOLEAN },
    feedbackBangla: { type: Type.STRING },
    explanationBangla: { type: Type.STRING },
    correctedExample: { type: Type.STRING },
  },
  required: ['isCorrect', 'feedbackBangla', 'explanationBangla'],
};

export function normalizePracticeStudioEvalOutput(
  raw: unknown,
  fallbackExpected: string
): PracticeStudioEvalApiResponse {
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
        ? 'চমৎকার! আপনার উত্তরটি সঠিক হয়েছে।'
        : 'উত্তরটি পুরোপুরি সঠিক হয়নি। নিচের আদর্শ উত্তর ও ব্যাখ্যাটি দেখে আবার চেষ্টা করুন।';
  const explanationBangla =
    typeof rec.explanationBangla === 'string' && rec.explanationBangla.trim()
      ? rec.explanationBangla.trim()
      : isCorrect
        ? 'অর্থ ও ব্যাকরণ দুটোই ঠিক আছে।'
        : 'শব্দের সঠিক ব্যবহার ও ব্যাকরণ মিলিয়ে আবার চেষ্টা করুন।';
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

async function evaluateWithGemini(
  input: PracticeStudioEvalRequestPayload
): Promise<PracticeStudioEvalApiResponse> {
  const response = await callGeminiWithTimeoutAndRetry(
    {
      model: GEMINI_MODEL,
      contents: buildEvalPrompt(input),
      config: {
        systemInstruction:
          "You are a fair, supportive English-to-Bangla practice evaluator for Saiful's Vocab. Accept natural grammatical English answers with equivalent meaning, reject meaning-changing or ungrammatical answers, and write clear Bangla explanations.",
        responseMimeType: 'application/json',
        responseSchema: PRACTICE_EVAL_SCHEMA,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    },
    {
      timeoutMs: 18_000,
      maxRetries: 1,
      operationName: 'Practice answer evaluation',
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

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw Object.assign(new Error('AI evaluator returned malformed JSON.'), { statusCode: 502 });
  }

  return normalizePracticeStudioEvalOutput(parsed, input.expectedAnswer);
}

export async function handlePracticeStudioEvaluateRequest(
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
    const rate = evalRateLimiter.check(`${authCheck.userId}:${clientIp}`);
    if (!rate.allowed) {
      res.setHeader?.('Retry-After', String(rate.retryAfterSeconds));
      res.status(429).json(
        buildApiErrorBody(
          `Too many evaluation requests. Please wait ${rate.retryAfterSeconds} seconds.`,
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

    const validation = validatePracticeStudioEvalInput(rawBody);
    if (!validation.ok) {
      res.status(400).json(buildApiErrorBody(validation.error, { code: 'VALIDATION_ERROR' }));
      return;
    }

    const result = await evaluateWithGemini(validation.payload);
    res.status(200).json({
      success: true,
      model: GEMINI_MODEL,
      ...result,
    });
  } catch (err) {
    const statusCode = extractStatusCode(err, 500);
    const message = extractErrorMessage(err, 'Failed to evaluate practice answer.');
    res.status(statusCode).json(
      buildApiErrorBody(message, {
        code: statusCode === 504 ? 'UPSTREAM_TIMEOUT' : 'EVALUATION_FAILED',
      })
    );
  }
}
