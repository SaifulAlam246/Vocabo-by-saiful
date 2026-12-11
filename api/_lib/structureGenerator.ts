import { ThinkingLevel, Type } from '@google/genai';
import {
  buildApiErrorBody,
  callGeminiWithTimeoutAndRetry,
  extractErrorMessage,
  extractStatusCode,
  GEMINI_MODEL,
  verifyAdminFromBearerToken,
  type MinimalRequest,
  type MinimalResponse,
} from './serverAuth.js';

export type GeneratedDifficulty = 'beginner' | 'intermediate' | 'advanced';
export type GeneratedPracticeType =
  | 'bn-to-en'
  | 'fill-blank'
  | 'sentence-completion'
  | 'make-your-own';

export interface CategoryHint {
  id: string;
  slug: string;
  name: string;
  banglaName?: string;
}

export interface GeneratedStructureExample {
  english: string;
  bangla: string;
}

export interface GeneratedStructureMistake {
  incorrect: string;
  correct: string;
  explanationBangla: string;
}

export interface GeneratedStructureExercise {
  practiceType: GeneratedPracticeType;
  promptEnglish: string;
  promptBangla: string;
  hintBangla: string;
  expectedAnswer: string;
  acceptedAnswers: string[];
  explanationBangla: string;
}

export interface GeneratedSentenceStructurePayload {
  title: string;
  banglaMeaning: string;
  explanationBangla: string;
  formula: string;
  difficulty: GeneratedDifficulty;
  categorySlug: string;
  categoryName: string;
  usageNote: string;
  examples: GeneratedStructureExample[];
  commonMistakes: GeneratedStructureMistake[];
  exercises: GeneratedStructureExercise[];
}

const DEFAULT_CATEGORIES: CategoryHint[] = [
  { id: 'cat_basic_patterns', slug: 'basic-sentence-patterns', name: 'Basic Sentence Patterns' },
  { id: 'cat_daily_conversation', slug: 'daily-conversation', name: 'Daily Conversation' },
  { id: 'cat_wants_needs', slug: 'wants-and-needs', name: 'Wants and Needs' },
  { id: 'cat_likes_dislikes', slug: 'likes-and-dislikes', name: 'Likes and Dislikes' },
  { id: 'cat_questions_answers', slug: 'questions-and-answers', name: 'Questions and Answers' },
  { id: 'cat_requests_offers', slug: 'requests-and-offers', name: 'Requests and Offers' },
  { id: 'cat_ability_possibility', slug: 'ability-and-possibility', name: 'Ability and Possibility' },
  { id: 'cat_advice_suggestions', slug: 'advice-and-suggestions', name: 'Advice and Suggestions' },
  { id: 'cat_opinions_feelings', slug: 'opinions-and-feelings', name: 'Opinions and Feelings' },
  { id: 'cat_past_experiences', slug: 'past-experiences', name: 'Past Experiences' },
  { id: 'cat_future_plans', slug: 'future-plans', name: 'Future Plans' },
  { id: 'cat_comparisons', slug: 'comparisons', name: 'Comparisons' },
  { id: 'cat_conditional_sentences', slug: 'conditional-sentences', name: 'Conditional Sentences' },
  { id: 'cat_advanced_patterns', slug: 'advanced-sentence-patterns', name: 'Advanced Sentence Patterns' },
];

const ALLOWED_DIFFICULTIES = new Set<GeneratedDifficulty>([
  'beginner',
  'intermediate',
  'advanced',
]);

const REQUIRED_PRACTICE_TYPES: GeneratedPracticeType[] = [
  'bn-to-en',
  'fill-blank',
  'sentence-completion',
  'make-your-own',
];

const MAX_PATTERN_LENGTH = 160;

export function normalizePatternInput(rawPattern: unknown): string {
  if (typeof rawPattern !== 'string') return '';
  return rawPattern.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function isValidPatternInput(pattern: string): boolean {
  if (!pattern || pattern.length < 2 || pattern.length > MAX_PATTERN_LENGTH) return false;
  // Must contain at least two ASCII letters and no control characters
  if (!/[A-Za-z]{2,}/.test(pattern)) return false;
  if (/[\x00-\x1F\x7F]/.test(pattern)) return false;
  return true;
}

function buildStructurePrompt(pattern: string, categories: CategoryHint[]): string {
  const categoryList = categories
    .map((c) => `- ${c.slug} (${c.name}${c.banglaName ? ` — ${c.banglaName}` : ''})`)
    .join('\n');

  return [
    `Generate a complete, learner-friendly English sentence structure lesson for Bangla-speaking learners of Saiful's Vocab.`,
    `Target Sentence Structure Pattern: "${pattern}"`,
    '',
    'Available Categories (choose the single best-fitting categorySlug from this list):',
    categoryList,
    '',
    'Requirements:',
    'A. Basic Information:',
    '- title: Clean, exact structure pattern title based on the admin prompt (preserve the pattern notation cleanly, e.g. "I want to + V1").',
    '- banglaMeaning: Concise Bangla pattern meaning showing how the structure translates (e.g. "আমি ... করতে চাই।").',
    '- explanationBangla: Detailed yet simple, beginner-friendly Bangla explanation (2-4 sentences) explaining what the structure means, when it is used, and exact grammar rules (verb form, subject agreement, etc.).',
    '- formula: Clear structural formula (e.g. "Subject + want to / wants to + V1 + Object.").',
    '- difficulty: One of "beginner", "intermediate", or "advanced".',
    '- categorySlug: Exact slug from the Available Categories list above.',
    '- usageNote: Practical usage rules and natural everyday tips in Bangla (with short English phrases where useful) on tone, formality, or common variations.',
    '',
    'B. 5 Practical Examples:',
    '- Exactly 5 distinct, natural, everyday English example sentences using this exact sentence structure.',
    '- Use realistic daily life situations relevant to Bangladeshi students and professionals (study, tea, Dhaka/office, family, hobbies, travel).',
    '- Pair each sentence with an accurate, natural Bangla translation.',
    '- Do NOT repeat or duplicate any example sentence.',
    '',
    'C. Common Mistakes (at least 3):',
    '- Provide 3 or 4 realistic mistakes Bangla-speaking learners commonly make with this structure.',
    '- Each mistake must have: incorrect, correct, and explanationBangla.',
    '',
    'D. 4 Interactive Exercises (one of each practiceType, in this order):',
    '1. practiceType = "bn-to-en": Bangla sentence prompt -> learner translates to English using this structure.',
    '   - promptEnglish: Short instruction like "Translate into English using \\"<pattern>\\":"',
    '   - promptBangla: Clear Bangla sentence to translate.',
    '   - expectedAnswer: Natural model English sentence.',
    '   - acceptedAnswers: 2-4 grammatically valid English translations with the same meaning.',
    '2. practiceType = "fill-blank": English sentence containing "______" for the missing key words.',
    '   - promptEnglish: English sentence with "______" (e.g. "I ______ visit my hometown next week.").',
    '   - promptBangla: Bangla meaning of the complete sentence.',
    '   - expectedAnswer: Exact missing phrase for the blank (and include the full completed sentence inside acceptedAnswers!).',
    '   - acceptedAnswers: Missing phrase variants + full completed sentence.',
    '3. practiceType = "sentence-completion": Open stem ending with "______.".',
    '   - promptEnglish: Incomplete English sentence ending in "______." using the pattern.',
    '   - promptBangla: Clear Bangla guidance/prompt.',
    '   - expectedAnswer: Complete natural English sentence.',
    '   - acceptedAnswers: 2-4 valid completions (both short tail and full sentence variants).',
    '4. practiceType = "make-your-own": Open sentence creation task.',
    '   - promptEnglish: Clear instruction asking the learner to write their own sentence using the pattern.',
    '   - promptBangla: Clear Bangla prompt explaining what topic to write about.',
    '   - expectedAnswer: Strong model English sentence.',
    '   - acceptedAnswers: 1-2 additional sample sentences.',
    '- Every exercise MUST include helpful hintBangla and explanationBangla.',
  ].join('\n');
}

const STRUCTURE_GENERATION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING, description: 'Sentence structure pattern title.' },
    banglaMeaning: { type: Type.STRING, description: 'Concise Bangla meaning of the pattern.' },
    explanationBangla: { type: Type.STRING, description: 'Simple Bangla grammar explanation.' },
    formula: { type: Type.STRING, description: 'Structural formula.' },
    difficulty: {
      type: Type.STRING,
      description: 'Difficulty level: beginner, intermediate, or advanced.',
    },
    categorySlug: {
      type: Type.STRING,
      description: 'Matching category slug from the provided category list.',
    },
    usageNote: {
      type: Type.STRING,
      description: 'Practical usage note in Bangla on tone/context.',
    },
    examples: {
      type: Type.ARRAY,
      description: 'Exactly 5 distinct everyday English examples with Bangla translations.',
      items: {
        type: Type.OBJECT,
        properties: {
          english: { type: Type.STRING },
          bangla: { type: Type.STRING },
        },
        required: ['english', 'bangla'],
      },
    },
    commonMistakes: {
      type: Type.ARRAY,
      description: '3 to 4 common learner mistakes with incorrect, correct, and Bangla explanation.',
      items: {
        type: Type.OBJECT,
        properties: {
          incorrect: { type: Type.STRING },
          correct: { type: Type.STRING },
          explanationBangla: { type: Type.STRING },
        },
        required: ['incorrect', 'correct', 'explanationBangla'],
      },
    },
    exercises: {
      type: Type.ARRAY,
      description:
        '4 interactive exercises covering bn-to-en, fill-blank, sentence-completion, and make-your-own.',
      items: {
        type: Type.OBJECT,
        properties: {
          practiceType: { type: Type.STRING },
          promptEnglish: { type: Type.STRING },
          promptBangla: { type: Type.STRING },
          hintBangla: { type: Type.STRING },
          expectedAnswer: { type: Type.STRING },
          acceptedAnswers: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          explanationBangla: { type: Type.STRING },
        },
        required: [
          'practiceType',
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
  required: [
    'title',
    'banglaMeaning',
    'explanationBangla',
    'formula',
    'difficulty',
    'categorySlug',
    'usageNote',
    'examples',
    'commonMistakes',
    'exercises',
  ],
};

function resolveCategory(
  rawSlug: unknown,
  categories: CategoryHint[]
): CategoryHint {
  const candidate = typeof rawSlug === 'string' ? rawSlug.trim().toLowerCase() : '';
  const exact = categories.find(
    (c) => c.slug.toLowerCase() === candidate || c.name.toLowerCase() === candidate
  );
  if (exact) return exact;

  const partial = categories.find(
    (c) =>
      candidate &&
      (c.slug.toLowerCase().includes(candidate) ||
        candidate.includes(c.slug.toLowerCase()) ||
        c.name.toLowerCase().includes(candidate))
  );
  if (partial) return partial;

  return categories[0] || DEFAULT_CATEGORIES[0];
}

export function validateGeneratedStructurePayload(
  raw: unknown,
  requestedPattern: string,
  categories: CategoryHint[] = DEFAULT_CATEGORIES
): GeneratedSentenceStructurePayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw Object.assign(new Error('Generated sentence structure was not a valid JSON object.'), {
      statusCode: 502,
    });
  }

  const rec = raw as Record<string, unknown>;
  const title =
    typeof rec.title === 'string' && rec.title.trim() ? rec.title.trim() : requestedPattern;
  const banglaMeaning =
    typeof rec.banglaMeaning === 'string' ? rec.banglaMeaning.trim() : '';
  const explanationBangla =
    typeof rec.explanationBangla === 'string' ? rec.explanationBangla.trim() : '';
  const formula = typeof rec.formula === 'string' ? rec.formula.trim() : '';
  const usageNote = typeof rec.usageNote === 'string' ? rec.usageNote.trim() : '';

  const rawDiff =
    typeof rec.difficulty === 'string' ? rec.difficulty.trim().toLowerCase() : '';
  const difficulty: GeneratedDifficulty = ALLOWED_DIFFICULTIES.has(rawDiff as GeneratedDifficulty)
    ? (rawDiff as GeneratedDifficulty)
    : 'beginner';

  if (!banglaMeaning || !explanationBangla || !formula) {
    throw Object.assign(
      new Error('Generated structure missed required meaning, explanation, or formula fields.'),
      { statusCode: 502 }
    );
  }

  const matchedCategory = resolveCategory(rec.categorySlug, categories);

  // Deduplicate and enforce 5 examples
  const examples: GeneratedStructureExample[] = [];
  const seenExamples = new Set<string>();
  if (Array.isArray(rec.examples)) {
    for (const item of rec.examples) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const english = typeof r.english === 'string' ? r.english.trim() : '';
      const bangla = typeof r.bangla === 'string' ? r.bangla.trim() : '';
      if (!english || !bangla) continue;
      const key = english.toLowerCase();
      if (seenExamples.has(key)) continue;
      seenExamples.add(key);
      examples.push({ english, bangla });
      if (examples.length === 5) break;
    }
  }

  if (examples.length !== 5) {
    throw Object.assign(
      new Error(
        `Generated structure returned ${examples.length} unique examples (expected 5). Please regenerate.`
      ),
      { statusCode: 502 }
    );
  }

  // Common mistakes (require >= 3)
  const commonMistakes: GeneratedStructureMistake[] = [];
  const seenMistakes = new Set<string>();
  if (Array.isArray(rec.commonMistakes)) {
    for (const item of rec.commonMistakes) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const incorrect = typeof r.incorrect === 'string' ? r.incorrect.trim() : '';
      const correct = typeof r.correct === 'string' ? r.correct.trim() : '';
      const exp = typeof r.explanationBangla === 'string' ? r.explanationBangla.trim() : '';
      if (!incorrect || !correct || !exp) continue;
      const key = `${incorrect.toLowerCase()}::${correct.toLowerCase()}`;
      if (seenMistakes.has(key)) continue;
      seenMistakes.add(key);
      commonMistakes.push({ incorrect, correct, explanationBangla: exp });
    }
  }

  if (commonMistakes.length < 3) {
    throw Object.assign(
      new Error(
        `Generated structure returned ${commonMistakes.length} common mistakes (at least 3 required). Please regenerate.`
      ),
      { statusCode: 502 }
    );
  }

  // Exercises: enforce all 4 types cleanly
  const exerciseByType = new Map<GeneratedPracticeType, GeneratedStructureExercise>();
  if (Array.isArray(rec.exercises)) {
    for (const item of rec.exercises) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const practiceTypeRaw =
        typeof r.practiceType === 'string' ? r.practiceType.trim().toLowerCase() : '';
      if (!REQUIRED_PRACTICE_TYPES.includes(practiceTypeRaw as GeneratedPracticeType)) continue;
      const practiceType = practiceTypeRaw as GeneratedPracticeType;
      if (exerciseByType.has(practiceType)) continue;

      const promptEnglish = typeof r.promptEnglish === 'string' ? r.promptEnglish.trim() : '';
      const promptBangla = typeof r.promptBangla === 'string' ? r.promptBangla.trim() : '';
      const hintBangla = typeof r.hintBangla === 'string' ? r.hintBangla.trim() : '';
      const expectedAnswer =
        typeof r.expectedAnswer === 'string' ? r.expectedAnswer.trim() : '';
      const expBangla =
        typeof r.explanationBangla === 'string' ? r.explanationBangla.trim() : '';
      const acceptedAnswers = Array.isArray(r.acceptedAnswers)
        ? r.acceptedAnswers
            .map((a) => (typeof a === 'string' ? a.trim() : ''))
            .filter(Boolean)
        : [];

      if (!promptEnglish && !promptBangla) continue;
      if (!expectedAnswer) continue;

      exerciseByType.set(practiceType, {
        practiceType,
        promptEnglish,
        promptBangla,
        hintBangla,
        expectedAnswer,
        acceptedAnswers: Array.from(new Set(acceptedAnswers)),
        explanationBangla: expBangla || explanationBangla,
      });
    }
  }

  const exercises = REQUIRED_PRACTICE_TYPES.map((t) => exerciseByType.get(t)).filter(
    (ex): ex is GeneratedStructureExercise => Boolean(ex)
  );

  if (exercises.length !== 4) {
    throw Object.assign(
      new Error(
        `Generated structure returned ${exercises.length} of 4 interactive exercise types. Please regenerate.`
      ),
      { statusCode: 502 }
    );
  }

  return {
    title,
    banglaMeaning,
    explanationBangla,
    formula,
    difficulty,
    categorySlug: matchedCategory.slug,
    categoryName: matchedCategory.name,
    usageNote,
    examples,
    commonMistakes,
    exercises,
  };
}

async function generateStructureWithGemini(
  pattern: string,
  categories: CategoryHint[]
): Promise<GeneratedSentenceStructurePayload> {
  const response = await callGeminiWithTimeoutAndRetry(
    {
      model: GEMINI_MODEL,
      contents: buildStructurePrompt(pattern, categories),
      config: {
        systemInstruction:
          "You are an expert English-to-Bangla spoken grammar teacher for Saiful's Vocab. Return strictly valid JSON matching the requested schema with 5 everyday examples, at least 3 realistic common mistakes, and 4 interactive exercises.",
        responseMimeType: 'application/json',
        responseSchema: STRUCTURE_GENERATION_SCHEMA,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    },
    {
      timeoutMs: 50_000,
      maxRetries: 1,
      operationName: 'Sentence structure generation',
    }
  );

  const finishReason = response.candidates?.[0]?.finishReason;
  const blockReason = response.promptFeedback?.blockReason;
  const rawText = (response.text ?? '').trim();

  if (!rawText) {
    const detail = blockReason
      ? `blocked (${blockReason})`
      : finishReason
        ? `finish reason: ${finishReason}`
        : 'empty response';
    throw Object.assign(
      new Error(`Gemini returned an empty response (${detail}). Please try generating again.`),
      { statusCode: 502 }
    );
  }

  const cleanedJsonText = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(cleanedJsonText);
  } catch {
    throw Object.assign(
      new Error(
        `Gemini returned malformed JSON${finishReason ? ` (${finishReason})` : ''}. Please try generating again.`
      ),
      { statusCode: 502 }
    );
  }

  return validateGeneratedStructurePayload(parsedRaw, pattern, categories);
}

export async function handleGenerateStructureRequest(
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
      pattern?: unknown;
      categories?: unknown;
    };

    const pattern = normalizePatternInput(body.pattern);
    if (!isValidPatternInput(pattern)) {
      res.status(400).json(
        buildApiErrorBody(
          `Please provide a valid English sentence structure pattern (2-${MAX_PATTERN_LENGTH} characters), e.g. "I want to + V1".`,
          { code: 'VALIDATION_ERROR' }
        )
      );
      return;
    }

    const categories: CategoryHint[] = [];
    if (Array.isArray(body.categories)) {
      for (const item of body.categories.slice(0, 50)) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Record<string, unknown>;
        const id = typeof r.id === 'string' ? r.id.trim() : '';
        const slug = typeof r.slug === 'string' ? r.slug.trim() : '';
        const name = typeof r.name === 'string' ? r.name.trim() : '';
        const banglaName = typeof r.banglaName === 'string' ? r.banglaName.trim() : undefined;
        if (slug && name) {
          categories.push({ id: id || slug, slug, name, banglaName });
        }
      }
    }

    const activeCategories = categories.length > 0 ? categories : DEFAULT_CATEGORIES;
    const structure = await generateStructureWithGemini(pattern, activeCategories);

    res.status(200).json({
      success: true,
      model: GEMINI_MODEL,
      structure,
    });
  } catch (err) {
    const statusCode = extractStatusCode(err, 500);
    const message = extractErrorMessage(err, 'Failed to generate sentence structure.');
    res.status(statusCode).json(
      buildApiErrorBody(message, {
        code: statusCode === 504 ? 'UPSTREAM_TIMEOUT' : 'GENERATION_FAILED',
      })
    );
  }
}
