import {
  SentenceStructure,
  SentenceStructureExercise,
} from '../types/sentenceStructures';
import { evaluateSentenceAnswerWithAi } from '../services/aiSentenceService';

export interface ExerciseEvaluationResult {
  isCorrect: boolean;
  feedbackBangla: string;
  correctAnswer: string;
  explanationBangla: string;
  evaluationSource?: 'exact' | 'rule' | 'semantic' | 'ai' | 'fallback';
}

export function normalizeEnglishAnswer(input: string): string {
  return input
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .trim()
    .toLowerCase()
    .replace(/\bi'm\b/g, 'i am')
    .replace(/\bi'd\b/g, 'i would')
    .replace(/\byou'd\b/g, 'you would')
    .replace(/\bwe'd\b/g, 'we would')
    .replace(/\bthey'd\b/g, 'they would')
    .replace(/\bi've\b/g, 'i have')
    .replace(/\byou've\b/g, 'you have')
    .replace(/\bwe've\b/g, 'we have')
    .replace(/\bthey've\b/g, 'they have')
    .replace(/\byou're\b/g, 'you are')
    .replace(/\bwe're\b/g, 'we are')
    .replace(/\bthey're\b/g, 'they are')
    .replace(/\bhe's\b/g, 'he is')
    .replace(/\bshe's\b/g, 'she is')
    .replace(/\bit's\b/g, 'it is')
    .replace(/\bthat's\b/g, 'that is')
    .replace(/\bthere's\b/g, 'there is')
    .replace(/\bdon't\b/g, 'do not')
    .replace(/\bdoesn't\b/g, 'does not')
    .replace(/\bdidn't\b/g, 'did not')
    .replace(/\bcan't\b/g, 'cannot')
    .replace(/\bcouldn't\b/g, 'could not')
    .replace(/\bwouldn't\b/g, 'would not')
    .replace(/\bwon't\b/g, 'will not')
    .replace(/\bshouldn't\b/g, 'should not')
    .replace(/\bisn't\b/g, 'is not')
    .replace(/\baren't\b/g, 'are not')
    .replace(/\bwasn't\b/g, 'was not')
    .replace(/\bweren't\b/g, 'were not')
    .replace(/\blet's\b/g, 'let us')
    .replace(/\bi'll\b/g, 'i will')
    .replace(/\byou'll\b/g, 'you will')
    .replace(/\bwe'll\b/g, 'we will')
    .replace(/\bthey'll\b/g, 'they will')
    .replace(/\bwanna\b/g, 'want to')
    .replace(/[.!?,"';:]+$/g, '')
    .replace(/[,;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildPatternDetectors(structureTitle: string): RegExp[] {
  const lower = structureTitle.toLowerCase();
  if (lower.includes('want to')) return [/\bwants?\s+to\s+[a-z]{2,}/i];
  if (lower.includes('good at')) return [/\b(am|is|are|was|were)\s+(very\s+)?good\s+at\s+\w+/i];
  if (lower.includes('it takes')) return [/\bit\s+takes?\b.*\bto\s+[a-z]{2,}/i];
  if (lower.includes('enjoy')) return [/\benjoys?\s+[a-z]+ing\b/i];
  if (lower.includes('how often')) return [/\bhow\s+often\s+(do|does|did)\b/i];
  if (lower.includes('could you please')) return [/\bcould\s+you\s+(please\s+)?[a-z]{2,}/i];
  if (lower.includes('will be able to')) return [/\bwill\s+(not\s+)?be\s+able\s+to\s+[a-z]{2,}/i];
  if (lower.includes('should') || lower.includes('why don')) {
    return [/\bshould(n't|\s+not)?\s+[a-z]{2,}/i, /\bwhy\s+(don't|do\s+not)\s+(you|we)\s+[a-z]{2,}/i];
  }
  if (lower.includes('in my opinion') || lower.includes('i feel that')) {
    return [/\bin\s+my\s+opinion\b/i, /\bi\s+feel\s+(that\s+)?\w+/i];
  }
  if (lower.includes('used to')) return [/\bused\s+to\s+[a-z]{2,}/i];
  if (lower.includes('going to')) return [/\b(am|is|are)\s+going\s+to\s+[a-z]{2,}/i];
  if (lower.includes('as + adjective + as') || lower.includes('as ')) {
    return [/\bas\s+[a-z]+\s+as\b/i];
  }
  if (lower.includes('if +')) return [/\bif\b.+\bwill\b/i];
  if (lower.includes('not only')) return [/\bnot\s+only\b.+\bbut\s+also\b/i];
  return [];
}

function containsBanglaCharacters(text: string): boolean {
  return /[\u0980-\u09FF]/.test(text);
}

/**
 * Checks known high-frequency learner grammar errors across structures so
 * ungrammatical sentences are never falsely accepted by heuristic or partial matchers.
 */
function detectExplicitGrammarTrap(
  structure: SentenceStructure,
  userTrimmed: string,
  explanationBangla: string
): ExerciseEvaluationResult | null {
  const titleLower = structure.title.toLowerCase();

  if (titleLower.includes('want to')) {
    if (/\bwants?\s+to\s+[a-z]+ing\b/i.test(userTrimmed)) {
      return {
        isCorrect: false,
        feedbackBangla:
          'ছোট্ট ব্যাকরণগত ভুল হয়েছে: "want to"-এর পর verb-এর সাথে "-ing" যোগ হয় না; মূল রূপ (V1) বসে।',
        correctAnswer: '',
        explanationBangla,
        evaluationSource: 'rule',
      };
    }
    if (/\b(he|she|it)\s+want\s+to\b/i.test(userTrimmed)) {
      return {
        isCorrect: false,
        feedbackBangla:
          'লক্ষ্য করুন: Subject যদি He/She/It হয়, তাহলে "want"-এর সাথে "s" যুক্ত হয়ে "wants to" হয়।',
        correctAnswer: '',
        explanationBangla,
        evaluationSource: 'rule',
      };
    }
    if (/\bi\s+wants\s+to\b/i.test(userTrimmed)) {
      return {
        isCorrect: false,
        feedbackBangla: '"I"-এর সাথে "wants" নয়, "want to" ব্যবহার করুন।',
        correctAnswer: '',
        explanationBangla,
        evaluationSource: 'rule',
      };
    }
  }

  if (titleLower.includes('enjoy') && /\benjoys?\s+to\s+[a-z]+/i.test(userTrimmed)) {
    return {
      isCorrect: false,
      feedbackBangla:
        'লক্ষ্য করুন: "enjoy"-এর পরে "to + V1" বসে না; সরাসরি "enjoy + V-ing" ব্যবহার করুন।',
      correctAnswer: '',
      explanationBangla,
      evaluationSource: 'rule',
    };
  }

  if (titleLower.includes('will be able to') && /\bwill\s+can\b/i.test(userTrimmed)) {
    return {
      isCorrect: false,
      feedbackBangla: '"will can" একসাথে বসে না; এর পরিবর্তে "will be able to" ব্যবহার করুন।',
      correctAnswer: '',
      explanationBangla,
      evaluationSource: 'rule',
    };
  }

  if (titleLower.includes('good at') && /\bgood\s+in\b/i.test(userTrimmed)) {
    return {
      isCorrect: false,
      feedbackBangla: 'কোনো বিষয়ে দক্ষতা বোঝাতে "good in" নয়, "good at" ব্যবহার করুন।',
      correctAnswer: '',
      explanationBangla,
      evaluationSource: 'rule',
    };
  }

  if (titleLower.includes('used to') && !/\b(am|is|are|was|were|get|got)\s+used\s+to\b/i.test(userTrimmed)) {
    if (/\bused\s+to\s+[a-z]+ing\b/i.test(userTrimmed)) {
      return {
        isCorrect: false,
        feedbackBangla:
          'অতীতের অভ্যাস বোঝাতে "used to"-এর পর verb-এর মূল রূপ (V1) বসে, "-ing" নয়।',
        correctAnswer: '',
        explanationBangla,
        evaluationSource: 'rule',
      };
    }
  }

  return null;
}

/**
 * Canonicalizes safe surface-level English variations that preserve identical
 * grammatical meaning (e.g., "every day" vs "everyday" vs "daily", time-adverb position,
 * "one" vs "a" before singular countable noun in translation tasks).
 */
function canonicalizeMeaningTokens(normalizedSentence: string): string[] {
  let s = normalizedSentence;

  // Normalize common equivalent time expressions
  s = s
    .replace(/\bevery\s+single\s+day\b/g, 'every_day')
    .replace(/\bevery\s+day\b/g, 'every_day')
    .replace(/\beveryday\b/g, 'every_day')
    .replace(/\bdaily\b/g, 'every_day')
    .replace(/\beach\s+day\b/g, 'every_day');

  // Normalize polite desire equivalence only when structure is "I want to + V1"
  s = s.replace(/\bi\s+would\s+like\s+to\b/g, 'i want to');

  // Normalize "a new" / "one new" -> "a new" (when expressing একটি)
  s = s.replace(/\bone\s+(new\s+[a-z]+)\b/g, 'a $1');

  const tokens = s.split(/\s+/).filter(Boolean);
  return tokens;
}

function isDeterministicSemanticEquivalent(
  structure: SentenceStructure,
  normalizedUser: string,
  normalizedCandidates: string[]
): boolean {
  const userTokens = canonicalizeMeaningTokens(normalizedUser);
  if (userTokens.length < 3) return false;

  // Check if user moved a trailing/leading time adverb ("every_day", "today", "tonight", "now")
  const movableTimeTokens = new Set(['every_day', 'today', 'tonight', 'now', 'tomorrow']);
  const stripEdgeTime = (tokens: string[]) => {
    const core: string[] = [];
    const timeBag: string[] = [];
    tokens.forEach((tok, idx) => {
      if ((idx === 0 || idx === tokens.length - 1) && movableTimeTokens.has(tok)) {
        timeBag.push(tok);
      } else {
        core.push(tok);
      }
    });
    return { core, timeBag: timeBag.sort() };
  };

  const userParts = stripEdgeTime(userTokens);

  for (const cand of normalizedCandidates) {
    const candTokens = canonicalizeMeaningTokens(cand);
    if (candTokens.join(' ') === userTokens.join(' ')) {
      return true;
    }

    const candParts = stripEdgeTime(candTokens);
    if (
      candParts.core.join(' ') === userParts.core.join(' ') &&
      candParts.timeBag.join(' ') === userParts.timeBag.join(' ')
    ) {
      return true;
    }

    // Handle optional "that" after "I feel" / "I think" / "In my opinion"
    const dropOptionalThat = (arr: string[]) =>
      arr.filter((t, i) => !(t === 'that' && i > 0 && ['feel', 'think', 'believe', 'hope'].includes(arr[i - 1])));

    if (
      structure.title.toLowerCase().includes('feel') &&
      dropOptionalThat(userTokens).join(' ') === dropOptionalThat(candTokens).join(' ')
    ) {
      return true;
    }
  }

  return false;
}

export function evaluateStructureExercise(
  structure: SentenceStructure,
  exercise: SentenceStructureExercise,
  rawUserAnswer: string
): ExerciseEvaluationResult {
  const userTrimmed = rawUserAnswer.trim();
  const explanationBangla =
    exercise.explanationBangla ||
    'গঠনটি (Formula) অনুসরণ করে সঠিক verb ও শব্দের ক্রম ব্যবহার করুন।';

  if (!userTrimmed) {
    return {
      isCorrect: false,
      feedbackBangla: 'অনুগ্রহ করে উত্তর লিখে তারপর Submit করুন।',
      correctAnswer: exercise.expectedAnswer,
      explanationBangla,
      evaluationSource: 'rule',
    };
  }

  if (containsBanglaCharacters(userTrimmed)) {
    return {
      isCorrect: false,
      feedbackBangla: 'অনুগ্রহ করে ইংরেজি অক্ষরে উত্তর লিখুন।',
      correctAnswer: exercise.expectedAnswer,
      explanationBangla,
      evaluationSource: 'rule',
    };
  }

  // Catch explicit high-frequency grammar mistakes BEFORE matching partial/open answers
  const grammarTrap = detectExplicitGrammarTrap(structure, userTrimmed, explanationBangla);
  if (grammarTrap) {
    return {
      ...grammarTrap,
      correctAnswer: exercise.expectedAnswer,
    };
  }

  const normalizedUser = normalizeEnglishAnswer(userTrimmed);
  const candidateAnswers = [
    exercise.expectedAnswer,
    ...(exercise.acceptedAnswers || []),
  ].filter(Boolean);

  const normalizedCandidates = candidateAnswers.map(normalizeEnglishAnswer);

  // 1. Exact or accepted-variant match
  if (normalizedCandidates.includes(normalizedUser)) {
    return {
      isCorrect: true,
      feedbackBangla: 'দারুণ! আপনার উত্তরটি সম্পূর্ণ সঠিক হয়েছে।',
      correctAnswer: exercise.expectedAnswer,
      explanationBangla,
      evaluationSource: 'exact',
    };
  }

  // 2. Deterministic meaning-preserving variations (e.g., time adverb placement, "daily"/"every day", contractions)
  if (
    (exercise.practiceType === 'bn-to-en' || exercise.practiceType === 'sentence-completion') &&
    isDeterministicSemanticEquivalent(structure, normalizedUser, normalizedCandidates)
  ) {
    return {
      isCorrect: true,
      feedbackBangla:
        'দারুণ! আপনার বাক্যটির অর্থ ও ব্যাকরণ সম্পূর্ণ সঠিক হয়েছে।',
      correctAnswer: exercise.expectedAnswer,
      explanationBangla,
      evaluationSource: 'semantic',
    };
  }

  // 3. Fill-in-the-blank: also check if learner typed full sentence replacing "______"
  if (exercise.practiceType === 'fill-blank' && exercise.promptEnglish.includes('______')) {
    for (const candidate of candidateAnswers) {
      const completed = exercise.promptEnglish
        .replace(/______+\s*(\([^)]+\))?/i, candidate)
        .trim();
      if (normalizeEnglishAnswer(completed) === normalizedUser) {
        return {
          isCorrect: true,
          feedbackBangla: 'চমৎকার! শূন্যস্থান পূরণ করে লেখা পুরো বাক্যটিই সঠিক হয়েছে।',
          correctAnswer: exercise.expectedAnswer,
          explanationBangla,
          evaluationSource: 'exact',
        };
      }
    }
  }

  // 4. Sentence-completion: accept either valid tail or full completed sentence
  if (exercise.practiceType === 'sentence-completion') {
    const promptPrefix = exercise.promptEnglish.replace(/______+\.?$/i, '').trim();
    const normPrefix = normalizeEnglishAnswer(promptPrefix);

    for (const candidate of candidateAnswers) {
      const normCand = normalizeEnglishAnswer(candidate);
      if (
        normPrefix &&
        (normCand === normalizeEnglishAnswer(`${promptPrefix} ${userTrimmed}`) ||
          normalizedUser === normalizeEnglishAnswer(`${promptPrefix} ${candidate}`))
      ) {
        return {
          isCorrect: true,
          feedbackBangla: 'খুব ভালো! আপনার বাক্য সম্পূর্ণ করার অংশটি সঠিক হয়েছে।',
          correctAnswer: exercise.expectedAnswer,
          explanationBangla,
          evaluationSource: 'exact',
        };
      }
    }

    // Check open-ended sensible English completion (at least 2 English words, no leftover blanks)
    const strippedTail = normalizedUser.startsWith(normPrefix)
      ? normalizedUser.slice(normPrefix.length).trim()
      : normalizedUser;
    const tailWords = strippedTail.split(/\s+/).filter((w) => /[a-z]/i.test(w));
    if (tailWords.length >= 2 && !userTrimmed.includes('_')) {
      if (
        structure.title.toLowerCase().includes('want to') &&
        /^[a-z]+ing\b/.test(tailWords[0])
      ) {
        return {
          isCorrect: false,
          feedbackBangla:
            'মনে রাখবেন, "want to"-এর পরে verb-এর সাথে "-ing" বসে না; মূল রূপ (V1) বসবে।',
          correctAnswer: exercise.expectedAnswer,
          explanationBangla,
          evaluationSource: 'rule',
        };
      }

      if (structure.title.toLowerCase().includes('enjoy') && tailWords[0] === 'to') {
        return {
          isCorrect: false,
          feedbackBangla: '"enjoy"-এর পরে "to" বসে না; সরাসরি verb-এর সাথে "-ing" যোগ করুন।',
          correctAnswer: exercise.expectedAnswer,
          explanationBangla,
          evaluationSource: 'rule',
        };
      }

      return {
        isCorrect: true,
        feedbackBangla:
          'ভালো হয়েছে! আপনার নিজের তৈরি বাক্যটি অর্থপূর্ণ ও গঠনের সাথে সামঞ্জস্যপূর্ণ। নিচে একটি আদর্শ উদাহরণ দেখুন।',
        correctAnswer: exercise.expectedAnswer,
        explanationBangla,
        evaluationSource: 'semantic',
      };
    }
  }

  // 5. Make-your-own sentence: check pattern anchors + basic English clause length
  if (exercise.practiceType === 'make-your-own') {
    const words = normalizedUser.split(/\s+/).filter((w) => /[a-z]/i.test(w));
    if (words.length < 4) {
      return {
        isCorrect: false,
        feedbackBangla:
          'একটি পূর্ণাঙ্গ ইংরেজি বাক্য লিখুন (অন্তত ৪টি শব্দ) যাতে কাঠামোটি পরিষ্কারভাবে বোঝা যায়।',
        correctAnswer: exercise.expectedAnswer,
        explanationBangla,
        evaluationSource: 'rule',
      };
    }

    const detectors = buildPatternDetectors(structure.title);
    if (detectors.length === 0 || detectors.some((rx) => rx.test(userTrimmed))) {
      return {
        isCorrect: true,
        feedbackBangla:
          'দারুণ চেষ্টা! আপনি নতুন কাঠামোটি সঠিকভাবে ব্যবহার করে নিজের বাক্য তৈরি করেছেন।',
        correctAnswer: exercise.expectedAnswer,
        explanationBangla,
        evaluationSource: 'semantic',
      };
    }

    return {
      isCorrect: false,
      feedbackBangla: `আপনার বাক্যে "${structure.title}" কাঠামোর মূল অংশটি স্পষ্টভাবে ব্যবহার করুন। নিচের আদর্শ উত্তরটি দেখে আবার চেষ্টা করুন।`,
      correctAnswer: exercise.expectedAnswer,
      explanationBangla,
      evaluationSource: 'rule',
    };
  }

  return {
    isCorrect: false,
    feedbackBangla:
      'উত্তরটি আদর্শ উত্তরের সাথে পুরোপুরি মেলেনি। গঠন ও অর্থ ঠিক আছে কি না তা যাচাই করে আবার চেষ্টা করুন।',
    correctAnswer: exercise.expectedAnswer,
    explanationBangla,
    evaluationSource: 'fallback',
  };
}

/**
 * Smart hybrid answer evaluation:
 * 1. Instant deterministic checks for empty/Bangla inputs, known grammar traps,
 *    exact accepted matches, and safe canonical variations.
 * 2. Server-side Gemini semantic & grammar evaluation for alternative valid English
 *    translations or open-ended answers so meaning-equivalent sentences pass without
 *    requiring word-for-word matches, while ungrammatical/wrong-meaning ones fail cleanly.
 */
export async function evaluateStructureExerciseSmart(
  structure: SentenceStructure,
  exercise: SentenceStructureExercise,
  rawUserAnswer: string,
  options?: { useAi?: boolean; signal?: AbortSignal }
): Promise<ExerciseEvaluationResult> {
  const localResult = evaluateStructureExercise(structure, exercise, rawUserAnswer);

  // Instant return for explicit grammar errors, empty inputs, Bangla text, or exact matches
  if (
    localResult.evaluationSource === 'exact' ||
    localResult.evaluationSource === 'rule'
  ) {
    return localResult;
  }

  // Also fast-accept deterministic semantic equivalents (e.g. adverb order / daily vs every day)
  if (localResult.isCorrect && localResult.evaluationSource === 'semantic' && exercise.practiceType === 'bn-to-en') {
    return localResult;
  }

  if (options?.useAi === false) {
    return localResult;
  }

  const userTrimmed = rawUserAnswer.trim();
  const wordCount = userTrimmed.split(/\s+/).filter(Boolean).length;

  // For single-word / very short fill-in-the-blank misses or candidate alternative translations,
  // consult server-side semantic evaluator whenever there is substantive English text
  if (wordCount === 0) {
    return localResult;
  }

  try {
    const aiResult = await evaluateSentenceAnswerWithAi(
      {
        practiceType: exercise.practiceType,
        structureTitle: structure.title,
        formula: structure.formula,
        banglaMeaning: structure.banglaMeaning,
        promptEnglish: exercise.promptEnglish,
        promptBangla: exercise.promptBangla,
        expectedAnswer: exercise.expectedAnswer,
        acceptedAnswers: exercise.acceptedAnswers || [],
        userAnswer: userTrimmed,
      },
      options?.signal
    );

    return {
      isCorrect: aiResult.isCorrect,
      feedbackBangla: aiResult.feedbackBangla,
      correctAnswer:
        aiResult.correctedExample && !aiResult.isCorrect
          ? aiResult.correctedExample
          : exercise.expectedAnswer,
      explanationBangla: aiResult.explanationBangla || localResult.explanationBangla,
      evaluationSource: 'ai',
    };
  } catch {
    // Graceful fallback if AI endpoint is unavailable/unconfigured (e.g. missing GEMINI_API_KEY)
    return {
      ...localResult,
      evaluationSource: localResult.isCorrect ? localResult.evaluationSource : 'fallback',
    };
  }
}
