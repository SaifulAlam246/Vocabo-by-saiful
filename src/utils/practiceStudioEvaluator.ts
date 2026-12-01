import { evaluatePracticeAnswerWithAi } from '../services/aiPracticeService';
import { PracticeAnswerFeedback, PracticeQuestion } from '../types/practiceStudio';
import { normalizeEnglishAnswer } from './sentenceEvaluator';

function containsBanglaCharacters(text: string): boolean {
  return /[\u0980-\u09FF]/.test(text);
}

function canonicalizeEnglishTokens(normalizedSentence: string): string[] {
  const s = normalizedSentence
    .replace(/\bevery\s+single\s+day\b/g, 'every_day')
    .replace(/\bevery\s+day\b/g, 'every_day')
    .replace(/\beveryday\b/g, 'every_day')
    .replace(/\bdaily\b/g, 'every_day')
    .replace(/\beach\s+day\b/g, 'every_day')
    .replace(/\bi\s+would\s+like\s+to\b/g, 'i want to')
    .replace(/\bone\s+(new\s+[a-z]+)\b/g, 'a $1');
  return s.split(/\s+/).filter(Boolean);
}

function isDeterministicSemanticMatch(
  normalizedUser: string,
  normalizedCandidates: string[]
): boolean {
  const userTokens = canonicalizeEnglishTokens(normalizedUser);
  if (userTokens.length < 2) return false;

  const movableTime = new Set(['every_day', 'today', 'tonight', 'now', 'tomorrow']);
  const splitTime = (tokens: string[]) => {
    const core: string[] = [];
    const times: string[] = [];
    tokens.forEach((tok, idx) => {
      if ((idx === 0 || idx === tokens.length - 1) && movableTime.has(tok)) {
        times.push(tok);
      } else {
        core.push(tok);
      }
    });
    return { core, times: times.sort() };
  };

  const userParts = splitTime(userTokens);

  for (const cand of normalizedCandidates) {
    const candTokens = canonicalizeEnglishTokens(cand);
    if (candTokens.join(' ') === userTokens.join(' ')) return true;
    const candParts = splitTime(candTokens);
    if (
      candParts.core.join(' ') === userParts.core.join(' ') &&
      candParts.times.join(' ') === userParts.times.join(' ')
    ) {
      return true;
    }
  }

  return false;
}

function detectCommonGrammarError(
  question: PracticeQuestion,
  userTrimmed: string
): PracticeAnswerFeedback | null {
  const labelLower = question.sourceLabel.toLowerCase();
  const baseExplanation =
    question.explanationBangla ||
    'গঠন ও ব্যাকরণের নিয়ম অনুসরণ করে সঠিক উত্তরটি লিখুন।';

  if (labelLower.includes('want to')) {
    if (/\bwants?\s+to\s+[a-z]+ing\b/i.test(userTrimmed)) {
      return {
        isCorrect: false,
        feedbackBangla:
          'ছোট্ট ব্যাকরণগত ভুল হয়েছে: "want to"-এর পর verb-এর সাথে "-ing" নয়, মূল রূপ (V1) বসে।',
        explanationBangla: baseExplanation,
        correctAnswer: question.expectedAnswer,
        evaluationSource: 'rule',
      };
    }
    if (/\b(he|she|it)\s+want\s+to\b/i.test(userTrimmed)) {
      return {
        isCorrect: false,
        feedbackBangla:
          'Subject He/She/It হলে "want"-এর সাথে "s" যুক্ত হয়ে "wants to" হয়।',
        explanationBangla: baseExplanation,
        correctAnswer: question.expectedAnswer,
        evaluationSource: 'rule',
      };
    }
  }

  if (labelLower.includes('enjoy') && /\benjoys?\s+to\s+[a-z]+/i.test(userTrimmed)) {
    return {
      isCorrect: false,
      feedbackBangla: '"enjoy"-এর পরে "to + V1" বসে না; সরাসরি "enjoy + V-ing" ব্যবহার করুন।',
      explanationBangla: baseExplanation,
      correctAnswer: question.expectedAnswer,
      evaluationSource: 'rule',
    };
  }

  if (labelLower.includes('good at') && /\bgood\s+in\b/i.test(userTrimmed)) {
    return {
      isCorrect: false,
      feedbackBangla: 'দক্ষতা বোঝাতে "good in" নয়, "good at" ব্যবহার করুন।',
      explanationBangla: baseExplanation,
      correctAnswer: question.expectedAnswer,
      evaluationSource: 'rule',
    };
  }

  if (labelLower.includes('will be able to') && /\bwill\s+can\b/i.test(userTrimmed)) {
    return {
      isCorrect: false,
      feedbackBangla: '"will can" একসাথে বসে না; এর পরিবর্তে "will be able to" ব্যবহার করুন।',
      explanationBangla: baseExplanation,
      correctAnswer: question.expectedAnswer,
      evaluationSource: 'rule',
    };
  }

  return null;
}

export function evaluatePracticeQuestionLocal(
  question: PracticeQuestion,
  rawUserAnswer: string
): PracticeAnswerFeedback & { needsAiCheck?: boolean } {
  const userTrimmed = rawUserAnswer.trim();
  const baseExplanation =
    question.explanationBangla || 'অর্থ ও ব্যাকরণ মিলিয়ে সঠিক উত্তরটি অনুশীলন করুন।';

  if (!userTrimmed) {
    return {
      isCorrect: false,
      feedbackBangla: 'অনুগ্রহ করে উত্তর নির্বাচন করুন বা লিখুন।',
      explanationBangla: baseExplanation,
      correctAnswer: question.expectedAnswer,
      evaluationSource: 'rule',
    };
  }

  if (question.inputMode === 'multiple-choice') {
    const isCorrect =
      normalizeEnglishAnswer(userTrimmed) === normalizeEnglishAnswer(question.expectedAnswer) ||
      userTrimmed === question.expectedAnswer;
    return {
      isCorrect,
      feedbackBangla: isCorrect
        ? 'সঠিক উত্তর! দারুণ হয়েছে।'
        : `উত্তরটি সঠিক হয়নি। সঠিক উত্তর হলো "${question.expectedAnswer}"।`,
      explanationBangla: baseExplanation,
      correctAnswer: question.expectedAnswer,
      evaluationSource: 'choice',
    };
  }

  if (question.exerciseType !== 'vocab-en-to-bn' && containsBanglaCharacters(userTrimmed)) {
    return {
      isCorrect: false,
      feedbackBangla: 'অনুগ্রহ করে ইংরেজি অক্ষরে উত্তর লিখুন।',
      explanationBangla: baseExplanation,
      correctAnswer: question.expectedAnswer,
      evaluationSource: 'rule',
    };
  }

  if (question.domain === 'sentence-structures') {
    const trap = detectCommonGrammarError(question, userTrimmed);
    if (trap) return trap;
  }

  const normalizedUser = normalizeEnglishAnswer(userTrimmed);
  const candidates = [question.expectedAnswer, ...(question.acceptedAnswers || [])].filter(Boolean);
  const normalizedCandidates = candidates.map(normalizeEnglishAnswer);

  // 1. Exact normalized match (handles case, punctuation, extra whitespace, contractions)
  if (normalizedCandidates.includes(normalizedUser)) {
    return {
      isCorrect: true,
      feedbackBangla: 'দারুণ! আপনার উত্তরটি সম্পূর্ণ সঠিক হয়েছে।',
      explanationBangla: baseExplanation,
      correctAnswer: question.expectedAnswer,
      evaluationSource: 'exact',
    };
  }

  // 2. Fill-blank full-sentence completion check
  if (
    (question.exerciseType === 'vocab-fill-blank' ||
      question.exerciseType === 'struct-fill-blank') &&
    question.promptEnglish.includes('______')
  ) {
    for (const cand of candidates) {
      const completed = question.promptEnglish.replace(/______+/i, cand).trim();
      if (normalizeEnglishAnswer(completed) === normalizedUser) {
        return {
          isCorrect: true,
          feedbackBangla: 'চমৎকার! শূন্যস্থান পূরণ করে লেখা পুরো বাক্যটিই সঠিক হয়েছে।',
          explanationBangla: baseExplanation,
          correctAnswer: question.expectedAnswer,
          evaluationSource: 'exact',
        };
      }
    }
  }

  // 3. Deterministic semantic variations (time adverb placement, contractions, daily/every day)
  if (isDeterministicSemanticMatch(normalizedUser, normalizedCandidates)) {
    return {
      isCorrect: true,
      feedbackBangla: 'দারুণ! আপনার বাক্যটির অর্থ ও ব্যাকরণ সম্পূর্ণ সঠিক হয়েছে।',
      explanationBangla: baseExplanation,
      correctAnswer: question.expectedAnswer,
      evaluationSource: 'semantic',
    };
  }

  // 4. Open-ended completion / sentence creation offline check
  if (
    question.exerciseType === 'vocab-create-sentence' ||
    question.exerciseType === 'vocab-complete-sentence'
  ) {
    const wordRoot = question.sourceLabel.trim().toLowerCase().slice(0, Math.max(3, question.sourceLabel.trim().length - 1));
    const words = normalizedUser.split(/\s+/).filter((w) => /[a-z]/i.test(w));
    const usesWord =
      normalizedUser.includes(question.sourceLabel.trim().toLowerCase()) ||
      (wordRoot.length >= 4 && normalizedUser.includes(wordRoot));

    if (words.length < 3) {
      return {
        isCorrect: false,
        feedbackBangla: `"${question.sourceLabel}" শব্দটি ব্যবহার করে একটি পূর্ণাঙ্গ অর্থপূর্ণ ইংরেজি বাক্য লিখুন।`,
        explanationBangla: baseExplanation,
        correctAnswer: question.expectedAnswer,
        evaluationSource: 'rule',
      };
    }

    if (!usesWord) {
      return {
        isCorrect: false,
        feedbackBangla: `আপনার বাক্যে "${question.sourceLabel}" শব্দটি ব্যবহার করা হয়নি।`,
        explanationBangla: baseExplanation,
        correctAnswer: question.expectedAnswer,
        evaluationSource: 'rule',
        needsAiCheck: true,
      };
    }

    return {
      isCorrect: true,
      feedbackBangla: 'সুন্দর চেষ্টা! আপনি লক্ষ্য করা শব্দটি ব্যবহার করে বাক্য তৈরি করেছেন।',
      explanationBangla: baseExplanation,
      correctAnswer: question.expectedAnswer,
      evaluationSource: 'semantic',
      needsAiCheck: true,
    };
  }

  if (
    question.exerciseType === 'struct-create-sentence' ||
    question.exerciseType === 'struct-complete-sentence'
  ) {
    const words = normalizedUser.split(/\s+/).filter((w) => /[a-z]/i.test(w));
    if (words.length < 3) {
      return {
        isCorrect: false,
        feedbackBangla: 'অন্তত ৩–৪টি শব্দ দিয়ে একটি স্পষ্ট ইংরেজি বাক্য বা সম্পূর্ণ অংশ লিখুন।',
        explanationBangla: baseExplanation,
        correctAnswer: question.expectedAnswer,
        evaluationSource: 'rule',
      };
    }

    return {
      isCorrect: false,
      feedbackBangla:
        'উত্তরটি আদর্শ উত্তরের সাথে পুরোপুরি মেলেনি। গঠন ও অর্থ ঠিক আছে কি না তা যাচাই করুন।',
      explanationBangla: baseExplanation,
      correctAnswer: question.expectedAnswer,
      evaluationSource: 'fallback',
      needsAiCheck: true,
    };
  }

  return {
    isCorrect: false,
    feedbackBangla:
      'উত্তরটি আদর্শ উত্তরের সাথে মেলেনি। নিচের সঠিক উত্তর ও বাংলা ব্যাখ্যাটি দেখে আবার চেষ্টা করুন।',
    explanationBangla: baseExplanation,
    correctAnswer: question.expectedAnswer,
    evaluationSource: 'fallback',
    needsAiCheck: true,
  };
}

export async function evaluatePracticeQuestionSmart(
  question: PracticeQuestion,
  rawUserAnswer: string,
  options?: { useAi?: boolean; signal?: AbortSignal }
): Promise<PracticeAnswerFeedback> {
  const local = evaluatePracticeQuestionLocal(question, rawUserAnswer);

  if (
    question.inputMode === 'multiple-choice' ||
    local.evaluationSource === 'choice' ||
    local.evaluationSource === 'exact' ||
    (local.evaluationSource === 'rule' && !local.needsAiCheck) ||
    (local.isCorrect && local.evaluationSource === 'semantic' && !local.needsAiCheck)
  ) {
    return {
      isCorrect: local.isCorrect,
      feedbackBangla: local.feedbackBangla,
      explanationBangla: local.explanationBangla,
      correctAnswer: local.correctAnswer,
      evaluationSource: local.evaluationSource,
    };
  }

  if (options?.useAi === false) {
    return {
      isCorrect: local.isCorrect,
      feedbackBangla: local.feedbackBangla,
      explanationBangla: local.explanationBangla,
      correctAnswer: local.correctAnswer,
      evaluationSource: local.evaluationSource,
    };
  }

  const userTrimmed = rawUserAnswer.trim();
  if (!userTrimmed) {
    return local;
  }

  try {
    const aiRes = await evaluatePracticeAnswerWithAi(
      {
        domain: question.domain,
        exerciseType: question.exerciseType,
        sourceLabel: question.sourceLabel,
        promptTitle: question.promptTitle,
        promptEnglish: question.promptEnglish,
        promptBangla: question.promptBangla,
        expectedAnswer: question.expectedAnswer,
        acceptedAnswers: question.acceptedAnswers,
        explanationBangla: question.explanationBangla,
        userAnswer: userTrimmed,
      },
      options?.signal
    );

    return {
      isCorrect: aiRes.isCorrect,
      feedbackBangla: aiRes.feedbackBangla,
      explanationBangla: aiRes.explanationBangla || local.explanationBangla,
      correctAnswer:
        !aiRes.isCorrect && aiRes.correctedExample
          ? aiRes.correctedExample
          : question.expectedAnswer,
      evaluationSource: 'ai',
    };
  } catch {
    return {
      isCorrect: local.isCorrect,
      feedbackBangla: local.feedbackBangla,
      explanationBangla: local.explanationBangla,
      correctAnswer: local.correctAnswer,
      evaluationSource: local.isCorrect ? local.evaluationSource : 'fallback',
    };
  }
}
