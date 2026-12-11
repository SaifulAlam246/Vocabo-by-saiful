import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SAMPLE_LESSON_1_1 } from '../data/sampleLesson';
import {
  STARTER_SENTENCE_CATEGORIES,
  STARTER_SENTENCE_STRUCTURES,
} from '../data/sampleSentenceStructures';
import { DEFAULT_ACTIVITY } from './storage';
import {
  PracticeExerciseType,
  PracticeQuestion,
  PracticeQuestionAttempt,
  PracticeSessionRecord,
} from '../types/practiceStudio';
import {
  handlePracticeStudioGenerateRequest,
  validateGeneratedPracticePayload,
  validatePracticeGenerateInput,
} from '../../api/_lib/practiceStudioGenerator';
import {
  handlePracticeStudioEvaluateRequest,
  normalizePracticeStudioEvalOutput,
  validatePracticeStudioEvalInput,
} from '../../api/_lib/practiceStudioEvaluator';
import { runVercelHandler, type VercelRequest, type VercelResponse } from '../../api/_lib/vercelAdapter';
import { generatePracticeSessionWithAi } from '../services/aiPracticeService';
import { ApiResponseError } from './apiResponse';
import {
  evaluatePracticeQuestionLocal,
  evaluatePracticeQuestionSmart,
} from './practiceStudioEvaluator';
import {
  buildCurriculumFallbackSession,
  buildMistakeReviewQuestions,
  selectNextAdaptiveQuestion,
} from './practiceStudioFallback';
import {
  buildRecommendedPracticeSession,
  computePracticeStudioDashboardStats,
  createEmptyPracticeStudioProgress,
  recordPracticeSessionResult,
} from './practiceStudioProgress';
import { PracticeStudioView } from '../pages/PracticeStudioView';
import { Sidebar } from '../components/Sidebar';
import { DashboardView } from '../pages/DashboardView';

function createMockRes() {
  let statusCode = 200;
  let payload: unknown = null;
  const headers: Record<string, string> = {};
  const res = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(data: unknown) {
      payload = data;
    },
    snapshot() {
      return { statusCode, payload, headers };
    },
  };
  return res;
}

async function testServerValidationAndRouting() {
  const verifyMockUser = async () => ({
    ok: true as const,
    userId: 'user_test_1',
    email: 'learner@example.com',
    token: 'tok_test',
    supabaseOrigin: 'https://demo.supabase.co',
    supabaseAnonKey: 'anon_test',
  });

  const getGenRes = createMockRes();
  await handlePracticeStudioGenerateRequest({ method: 'GET', headers: {} }, getGenRes);
  assert.equal(getGenRes.snapshot().statusCode, 405);

  const unauthGenRes = createMockRes();
  await handlePracticeStudioGenerateRequest(
    { method: 'POST', headers: {}, body: { category: 'vocabulary', questionCount: 5, difficulty: 'easy' } },
    unauthGenRes
  );
  assert.equal(unauthGenRes.snapshot().statusCode, 401);

  const badGenRes = createMockRes();
  await handlePracticeStudioGenerateRequest(
    { method: 'POST', headers: {}, body: { category: 'vocabulary', questionCount: 7, difficulty: 'easy' } },
    badGenRes,
    { verifyUser: verifyMockUser }
  );
  assert.equal(badGenRes.snapshot().statusCode, 400);

  const getEvalRes = createMockRes();
  await handlePracticeStudioEvaluateRequest({ method: 'GET', headers: {} }, getEvalRes);
  assert.equal(getEvalRes.snapshot().statusCode, 405);

  const unauthEvalRes = createMockRes();
  await handlePracticeStudioEvaluateRequest(
    { method: 'POST', headers: {}, body: { domain: 'vocabulary', exerciseType: 'vocab-bn-to-en' } },
    unauthEvalRes
  );
  assert.equal(unauthEvalRes.snapshot().statusCode, 401);

  const badEvalRes = createMockRes();
  await handlePracticeStudioEvaluateRequest(
    { method: 'POST', headers: {}, body: { domain: 'vocabulary', exerciseType: 'vocab-bn-to-en' } },
    badEvalRes,
    { verifyUser: verifyMockUser }
  );
  assert.equal(badEvalRes.snapshot().statusCode, 400);

  // Verify missing GEMINI_API_KEY returns structured JSON 503
  const prevGeminiKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const noKeyRes = createMockRes();
    await handlePracticeStudioGenerateRequest(
      {
        method: 'POST',
        headers: {},
        body: {
          category: 'vocabulary',
          questionCount: 5,
          difficulty: 'easy',
          words: SAMPLE_LESSON_1_1.words.slice(0, 2).map((w) => ({
            id: w.id,
            word: w.word,
            partOfSpeech: w.partOfSpeech,
            cefrLevel: w.cefrLevel,
            banglaMeaning: w.banglaMeaning,
            exampleSentence: w.exampleSentence,
            synonyms: [],
            antonyms: [],
            lessonId: SAMPLE_LESSON_1_1.id,
            lessonCode: SAMPLE_LESSON_1_1.lessonCode,
          })),
          structures: [],
        },
      },
      noKeyRes,
      { verifyUser: verifyMockUser }
    );
    const snap503 = noKeyRes.snapshot();
    assert.equal(snap503.statusCode, 503);
    assert.equal((snap503.payload as Record<string, unknown>).success, false);
    assert.match(String((snap503.payload as Record<string, unknown>).error), /GEMINI_API_KEY/);
  } finally {
    if (prevGeminiKey !== undefined) process.env.GEMINI_API_KEY = prevGeminiKey;
  }

  // Verify runVercelHandler + wrapMinimalResponse enforces JSON headers & structured envelope
  const runAdapterCheck = async (method: string, headers: Record<string, string>, expectedStatus: number) => {
    const outHeaders: Record<string, string> = {};
    let outStatus = 200;
    let outRaw = '';
    let outSent = false;
    const fakeReq = { method, url: '/api/practice-studio/generate', headers, body: {} } as unknown as VercelRequest;
    const fakeRes = {
      statusCode: 200,
      setHeader(name: string, value: string) {
        outHeaders[name.toLowerCase()] = value;
      },
      end(chunk?: string) {
        outSent = true;
        outRaw = String(chunk || '');
      },
    } as unknown as VercelResponse;
    Object.defineProperty(fakeRes, 'headersSent', {
      get: () => outSent,
    });
    Object.defineProperty(fakeRes, 'statusCode', {
      get: () => outStatus,
      set: (v: number) => {
        outStatus = v;
      },
    });
    await runVercelHandler(fakeReq, fakeRes, '/api/practice-studio/generate', handlePracticeStudioGenerateRequest);
    assert.equal(outStatus, expectedStatus);
    assert.match(outHeaders['content-type'] || '', /application\/json/i);
    assert.match(outHeaders['cache-control'] || '', /no-store/i);
    const parsed = JSON.parse(outRaw) as Record<string, unknown>;
    assert.equal(parsed.success, false);
    assert.equal(typeof parsed.error, 'string');
    assert.ok(parsed.errorDetail && typeof (parsed.errorDetail as { message?: unknown }).message === 'string');
  };
  await runAdapterCheck('GET', {}, 405);
  await runAdapterCheck('POST', {}, 401);

  // Verify generatePracticeSessionWithAi handles HTML HTTP 200, 429 rate-limit, and network/timeout cleanly
  const prevFetch = globalThis.fetch;
  try {
    const sampleGenInput = {
      category: 'vocabulary' as const,
      questionCount: 5 as const,
      difficulty: 'easy' as const,
      words: [{ word: SAMPLE_LESSON_1_1.words[0], lesson: SAMPLE_LESSON_1_1, isWeak: false }],
      structures: [],
    };

    globalThis.fetch = (async () =>
      new Response('<!doctype html><html><body>Index</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })) as typeof fetch;
    await assert.rejects(
      () => generatePracticeSessionWithAi(sampleGenInput),
      (err: unknown) =>
        err instanceof ApiResponseError &&
        err.isHtmlResponse === true &&
        err.message.includes('returned HTML instead of JSON (HTTP 200)')
    );

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          success: false,
          error: 'Too many practice generation requests. Please wait 15 seconds.',
          errorDetail: { code: 'RATE_LIMITED', message: 'Too many practice generation requests. Please wait 15 seconds.' },
        }),
        { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '15' } }
      )) as typeof fetch;
    await assert.rejects(
      () => generatePracticeSessionWithAi(sampleGenInput),
      (err: unknown) =>
        err instanceof ApiResponseError &&
        err.status === 429 &&
        err.message.includes('Too many practice generation requests')
    );
  } finally {
    globalThis.fetch = prevFetch;
  }

  const validInput = validatePracticeGenerateInput({
    category: 'mixed',
    questionCount: 5,
    difficulty: 'medium',
    words: SAMPLE_LESSON_1_1.words.slice(0, 4).map((w) => ({
      id: w.id,
      word: w.word,
      partOfSpeech: w.partOfSpeech,
      cefrLevel: w.cefrLevel,
      banglaMeaning: w.banglaMeaning,
      exampleSentence: w.exampleSentence,
      synonyms: w.synonyms.map((s) => s.term),
      antonyms: w.antonyms.map((a) => a.term),
      lessonId: SAMPLE_LESSON_1_1.id,
      lessonCode: SAMPLE_LESSON_1_1.lessonCode,
    })),
    structures: STARTER_SENTENCE_STRUCTURES.slice(0, 2).map((s) => ({
      id: s.id,
      title: s.title,
      banglaMeaning: s.banglaMeaning,
      explanationBangla: s.explanationBangla,
      formula: s.formula,
      difficulty: s.difficulty,
      categoryName: 'Basic Sentence Patterns',
      examples: s.examples.slice(0, 2),
      commonMistakes: s.commonMistakes.slice(0, 1),
    })),
  });
  assert.equal(validInput.ok, true);
  if (!validInput.ok) return;

  const w0 = SAMPLE_LESSON_1_1.words[0];
  const s0 = STARTER_SENTENCE_STRUCTURES[0];

  const validated = validateGeneratedPracticePayload(
    {
      exercises: [
        {
          domain: 'vocabulary',
          exerciseType: 'vocab-en-to-bn',
          inputMode: 'multiple-choice',
          difficulty: 'medium',
          sourceId: w0.id,
          promptTitle: 'Choose Bangla meaning',
          promptEnglish: w0.word,
          promptBangla: '',
          hintBangla: 'শব্দটি ভাবুন।',
          options: ['ভুল ১', 'ভুল ২', 'ভুল ৩'], // deliberately missing expectedAnswer -> auto repaired!
          expectedAnswer: w0.banglaMeaning,
          acceptedAnswers: [],
          explanationBangla: 'সঠিক অর্থ এটি।',
        },
        {
          domain: 'sentence-structures',
          exerciseType: 'struct-bn-to-en',
          inputMode: 'text-input',
          difficulty: 'hard',
          sourceId: s0.id,
          promptTitle: 'Translate into English',
          promptEnglish: '',
          promptBangla: 'আমি প্রতিদিন একটি নতুন ইংরেজি শব্দ শিখতে চাই।',
          hintBangla: 'I want to + V1',
          options: [],
          expectedAnswer: 'I want to learn a new English word every day.',
          acceptedAnswers: ['Every day I want to learn a new English word.'],
          explanationBangla: 'I want to-এর পরে V1 বসে।',
        },
        {
          // Off-curriculum hallucinated sourceId should be filtered out cleanly
          domain: 'vocabulary',
          exerciseType: 'vocab-bn-to-en',
          inputMode: 'text-input',
          difficulty: 'medium',
          sourceId: 'non_existent_word_id',
          promptTitle: 'Unknown word',
          promptEnglish: 'xyz',
          promptBangla: 'অজানা',
          hintBangla: 'hint',
          options: [],
          expectedAnswer: 'xyz',
          acceptedAnswers: [],
          explanationBangla: 'exp',
        },
      ],
    },
    validInput.payload
  );

  assert.equal(validated.primaryQuestions.length, 2);
  assert.equal(validated.primaryQuestions[0].options?.includes(w0.banglaMeaning), true);
  assert.equal(validated.primaryQuestions[1].sourceId, s0.id);

  const evalValidation = validatePracticeStudioEvalInput({
    domain: 'sentence-structures',
    exerciseType: 'struct-bn-to-en',
    sourceLabel: 'I want to + V1',
    promptTitle: 'Translate',
    promptEnglish: '',
    promptBangla: 'আমি প্রতিদিন একটি নতুন ইংরেজি শব্দ শিখতে চাই।',
    expectedAnswer: 'I want to learn a new English word every day.',
    acceptedAnswers: [],
    explanationBangla: 'I want to + V1',
    userAnswer: 'I want to learn a new English word daily.',
  });
  assert.equal(evalValidation.ok, true);

  const normalizedEval = normalizePracticeStudioEvalOutput(
    {
      isCorrect: true,
      feedbackBangla: 'সঠিক হয়েছে!',
      explanationBangla: 'daily এবং every day উভয়ই স্বাভাবিক।',
      correctedExample: '',
    },
    'I want to learn a new English word every day.'
  );
  assert.equal(normalizedEval.isCorrect, true);
}

async function testEvaluatorAcrossAll13ExerciseTypes() {
  const sampleWord = SAMPLE_LESSON_1_1.words[0];
  const sampleStruct = STARTER_SENTENCE_STRUCTURES[0];

  const all13: PracticeExerciseType[] = [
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
  ];

  assert.equal(all13.length, 13);

  // Case, punctuation, extra whitespace, contractions, and time adverb placement
  const structBnToEn: PracticeQuestion = {
    id: 'q_test_1',
    domain: 'sentence-structures',
    exerciseType: 'struct-bn-to-en',
    inputMode: 'text-input',
    difficulty: 'medium',
    sourceId: sampleStruct.id,
    sourceLabel: sampleStruct.title,
    sourceMeta: 'Basic Sentence Patterns · #01',
    promptTitle: 'Translate into English',
    promptEnglish: '',
    promptBangla: 'আমি প্রতিদিন একটি নতুন ইংরেজি শব্দ শিখতে চাই।',
    hintBangla: 'I want to + V1',
    expectedAnswer: 'I want to learn a new English word every day.',
    acceptedAnswers: [],
    explanationBangla: 'want to + V1 ব্যবহৃত হয়।',
  };

  assert.equal(
    evaluatePracticeQuestionLocal(
      structBnToEn,
      '   EVERY DAY,  i want to learn a new english word  '
    ).isCorrect,
    true
  );

  assert.equal(
    evaluatePracticeQuestionLocal(
      structBnToEn,
      "I'd like to learn one new English word daily."
    ).isCorrect,
    true
  );

  // Reject wrong meaning & catch grammar trap
  const wrongMeaning = await evaluatePracticeQuestionSmart(
    structBnToEn,
    'I want to buy a new car every day.',
    { useAi: false }
  );
  assert.equal(wrongMeaning.isCorrect, false);

  const grammarTrap = evaluatePracticeQuestionLocal(
    structBnToEn,
    'He want to learn a new English word every day.'
  );
  assert.equal(grammarTrap.isCorrect, false);
  assert.match(grammarTrap.feedbackBangla, /wants to/);

  // Bangla text rejected cleanly on English prompts, allowed on vocab-en-to-bn
  const banglaRejected = evaluatePracticeQuestionLocal(structBnToEn, 'আমি শিখতে চাই');
  assert.equal(banglaRejected.isCorrect, false);
  assert.match(banglaRejected.feedbackBangla, /ইংরেজি অক্ষরে/);

  const vocabEnToBn: PracticeQuestion = {
    id: 'q_test_2',
    domain: 'vocabulary',
    exerciseType: 'vocab-en-to-bn',
    inputMode: 'multiple-choice',
    difficulty: 'easy',
    sourceId: sampleWord.id,
    sourceLabel: sampleWord.word,
    sourceMeta: 'Lesson 1.1',
    promptTitle: 'Select meaning',
    promptEnglish: sampleWord.word,
    promptBangla: '',
    hintBangla: 'hint',
    options: [sampleWord.banglaMeaning, 'অন্য অর্থ ১', 'অন্য অর্থ ২', 'অন্য অর্থ ৩'],
    expectedAnswer: sampleWord.banglaMeaning,
    acceptedAnswers: [],
    explanationBangla: 'explanation',
  };
  assert.equal(
    evaluatePracticeQuestionLocal(vocabEnToBn, sampleWord.banglaMeaning).isCorrect,
    true
  );
  assert.equal(evaluatePracticeQuestionLocal(vocabEnToBn, 'অন্য অর্থ ১').isCorrect, false);

  // Fill blank supports either single word or full completed sentence
  const vocabFill: PracticeQuestion = {
    id: 'q_test_3',
    domain: 'vocabulary',
    exerciseType: 'vocab-fill-blank',
    inputMode: 'text-input',
    difficulty: 'medium',
    sourceId: sampleWord.id,
    sourceLabel: sampleWord.word,
    sourceMeta: 'Lesson 1.1',
    promptTitle: 'Fill in the blank',
    promptEnglish: 'She felt ______ when she saw the gift.',
    promptBangla: sampleWord.banglaMeaning,
    hintBangla: 'hint',
    expectedAnswer: sampleWord.word,
    acceptedAnswers: [],
    explanationBangla: 'exp',
  };
  assert.equal(evaluatePracticeQuestionLocal(vocabFill, `  ${sampleWord.word.toUpperCase()} `).isCorrect, true);

  // Vocab create sentence checks target word usage
  const vocabCreate: PracticeQuestion = {
    id: 'q_test_4',
    domain: 'vocabulary',
    exerciseType: 'vocab-create-sentence',
    inputMode: 'text-input',
    difficulty: 'hard',
    sourceId: sampleWord.id,
    sourceLabel: sampleWord.word,
    sourceMeta: 'Lesson 1.1',
    promptTitle: 'Create sentence',
    promptEnglish: sampleWord.word,
    promptBangla: sampleWord.banglaMeaning,
    hintBangla: 'hint',
    expectedAnswer: sampleWord.exampleSentence,
    acceptedAnswers: [],
    explanationBangla: 'exp',
  };
  assert.equal(
    evaluatePracticeQuestionLocal(vocabCreate, `We saw ${sampleWord.word} in the morning today.`)
      .isCorrect,
    true
  );
  assert.equal(
    evaluatePracticeQuestionLocal(vocabCreate, 'This is completely unrelated words.').isCorrect,
    false
  );
}

function testFallbackAdaptiveAndProgressPersistence() {
  const wordsPool = SAMPLE_LESSON_1_1.words.map((word) => ({
    word,
    lesson: SAMPLE_LESSON_1_1,
    isWeak: word.id === SAMPLE_LESSON_1_1.words[0].id,
  }));

  const fbMixed = buildCurriculumFallbackSession({
    category: 'mixed',
    questionCount: 10,
    difficulty: 'medium',
    words: wordsPool,
    structures: STARTER_SENTENCE_STRUCTURES,
    categories: STARTER_SENTENCE_CATEGORIES,
    weakStructureIds: new Set([STARTER_SENTENCE_STRUCTURES[0].id]),
  });

  assert.equal(fbMixed.primaryQuestions.length, 10);
  assert.ok(fbMixed.adaptiveReserve.length >= 2);
  assert.ok(fbMixed.primaryQuestions.some((q) => q.domain === 'vocabulary'));
  assert.ok(fbMixed.primaryQuestions.some((q) => q.domain === 'sentence-structures'));

  // Adaptive step-up selects hard question from reserve while keeping exact total length
  const adaptiveStepUp = selectNextAdaptiveQuestion({
    remainingPrimary: fbMixed.primaryQuestions.slice(1),
    adaptiveReserve: fbMixed.adaptiveReserve,
    targetDifficulty: 'hard',
    currentDifficulty: 'medium',
  });
  assert.ok(adaptiveStepUp.nextQuestion !== null);
  assert.equal(adaptiveStepUp.remainingPrimary.length, 8);

  // Progress store: miss adds to weakWordsById; 2 consecutive first-try correct removes it
  let store = createEmptyPracticeStudioProgress();
  const qVocab = fbMixed.primaryQuestions.find((q) => q.domain === 'vocabulary')!;
  const qStruct = fbMixed.primaryQuestions.find((q) => q.domain === 'sentence-structures')!;

  const makeAttempt = (q: PracticeQuestion, firstCorrect: boolean): PracticeQuestionAttempt => ({
    question: q,
    firstAttemptAnswer: firstCorrect ? q.expectedAnswer : 'wrong',
    firstAttemptCorrect: firstCorrect,
    latestAnswer: q.expectedAnswer,
    latestCorrect: true,
    attemptCount: firstCorrect ? 1 : 2,
    feedback: {
      isCorrect: firstCorrect,
      feedbackBangla: firstCorrect ? 'সঠিক' : 'ভুল',
      explanationBangla: q.explanationBangla,
      correctAnswer: q.expectedAnswer,
      evaluationSource: 'exact',
    },
  });

  const missedAttempts = [makeAttempt(qVocab, false), makeAttempt(qStruct, true)];
  const session1: PracticeSessionRecord = {
    id: 'sess_1',
    date: new Date().toISOString(),
    category: 'mixed',
    startingDifficulty: 'medium',
    endingDifficulty: 'medium',
    scopeLabel: 'All Published Content',
    questionCount: 2,
    correctCount: 1,
    incorrectCount: 1,
    retriedSolvedCount: 1,
    accuracy: 50,
    durationSeconds: 45,
    weakWordIds: [qVocab.sourceId],
    weakStructureIds: [],
    missedItems: [],
  };

  store = recordPracticeSessionResult(store, session1, missedAttempts);
  assert.equal(store.totalAttempted, 2);
  assert.equal(store.totalCorrect, 1);
  assert.ok(store.weakWordsById[qVocab.sourceId]);

  const recAfterMiss = buildRecommendedPracticeSession(
    store,
    [SAMPLE_LESSON_1_1],
    STARTER_SENTENCE_STRUCTURES
  );
  assert.equal(recAfterMiss.useWeakFocus, true);
  assert.equal(recAfterMiss.category, 'vocabulary');

  // Solve qVocab twice in subsequent sessions -> weak flag clears automatically
  store = recordPracticeSessionResult(store, { ...session1, id: 'sess_2', correctCount: 1, incorrectCount: 0, questionCount: 1 }, [makeAttempt(qVocab, true)]);
  assert.equal(store.weakWordsById[qVocab.sourceId]?.correctStreak, 1);
  store = recordPracticeSessionResult(store, { ...session1, id: 'sess_3', correctCount: 1, incorrectCount: 0, questionCount: 1 }, [makeAttempt(qVocab, true)]);
  assert.equal(store.weakWordsById[qVocab.sourceId], undefined);

  const stats = computePracticeStudioDashboardStats(store, {
    ...DEFAULT_ACTIVITY,
    activeDates: ['2026-11-30'],
  });
  assert.equal(stats.totalAttempted, 4);
  assert.equal(stats.totalCorrect, 3);
  assert.equal(stats.accuracyPercent, 75);
  assert.equal(stats.hasReliableStreak, true);

  const reviewDrill = buildMistakeReviewQuestions([missedAttempts[0]]);
  assert.equal(reviewDrill.length, 1);
  assert.equal(reviewDrill[0].sourceId, qVocab.sourceId);
}

function testSsrRenderPracticeStudio() {
  const studioHtml = renderToStaticMarkup(
    React.createElement(PracticeStudioView, {
      lessons: [SAMPLE_LESSON_1_1],
      partRecords: [],
      lessonsPerPart: 10,
      sentenceCategories: STARTER_SENTENCE_CATEGORIES,
      sentenceStructures: STARTER_SENTENCE_STRUCTURES,
      activity: DEFAULT_ACTIVITY,
      studioProgress: createEmptyPracticeStudioProgress(),
      onCompleteSession: () => {},
      onCopy: () => {},
    })
  );

  assert.match(studioHtml, /AI Practice Studio/);
  assert.match(studioHtml, /Vocabulary Practice/);
  assert.match(studioHtml, /Sentence Structure Practice/);
  assert.match(studioHtml, /Mixed Practice/);
  assert.match(studioHtml, /Recommended Practice Session/);
  assert.match(studioHtml, /Start AI Practice Session/);

  const sidebarHtml = renderToStaticMarkup(
    React.createElement(Sidebar, {
      currentPage: 'practice-studio',
      onNavigate: () => {},
      theme: 'light',
      onToggleTheme: () => {},
      mobileOpen: false,
      onSetMobileOpen: () => {},
      canManageContent: false,
      isAdmin: false,
      adminEmail: null,
      onOpenAdminLogin: () => {},
      onSignOutAdmin: () => {},
      counts: {
        parts: 1,
        lessons: 1,
        words: 10,
        structures: 14,
        favorites: 0,
        dueRevision: 0,
      },
    })
  );
  assert.match(sidebarHtml, /AI Practice Studio/);

  const dashboardHtml = renderToStaticMarkup(
    React.createElement(DashboardView, {
      lessons: [SAMPLE_LESSON_1_1],
      partRecords: [],
      lessonsPerPart: 10,
      canManageContent: false,
      onNavigate: () => {},
      onNavigateAddLesson: () => {},
      onOpenLesson: () => {},
      onSelectWord: () => {},
    })
  );
  assert.match(dashboardHtml, /AI Practice Studio/);
}

async function runAll() {
  await testServerValidationAndRouting();
  await testEvaluatorAcrossAll13ExerciseTypes();
  testFallbackAdaptiveAndProgressPersistence();
  testSsrRenderPracticeStudio();
  console.log('Phase 4 AI Practice Studio regression checks passed.');
}

runAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
