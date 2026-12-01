import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  STARTER_SENTENCE_CATEGORIES,
  STARTER_SENTENCE_STRUCTURES,
} from '../data/sampleSentenceStructures';
import {
  evaluateStructureExercise,
  evaluateStructureExerciseSmart,
  normalizeEnglishAnswer,
} from './sentenceEvaluator';
import {
  computeSentenceProgressOverview,
  recordStructurePracticeAttempt,
  toggleStructureFavorite,
  updateStructureStatus,
} from './sentenceProgress';
import { SentenceStructuresView } from '../pages/SentenceStructuresView';
import { AdminSentenceStructuresManager } from '../components/AdminSentenceStructuresManager';
import { Sidebar } from '../components/Sidebar';
import { SentenceStructureProgressStore } from '../types/sentenceStructures';
import {
  handleGenerateStructureRequest,
  isValidPatternInput,
  validateGeneratedStructurePayload,
} from '../../api/_lib/structureGenerator';
import {
  handlePracticeEvaluateRequest,
  normalizeEvaluationModelOutput,
  validatePracticeEvaluationInput,
} from '../../api/_lib/sentencePracticeEvaluator';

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

function testStarterDatasetCompleteness() {
  assert.equal(STARTER_SENTENCE_CATEGORIES.length, 14, 'Expected all 14 starter categories');
  assert.ok(
    STARTER_SENTENCE_STRUCTURES.length >= 14,
    'Expected at least 14 starter sentence structures'
  );

  const categoryIds = new Set(STARTER_SENTENCE_CATEGORIES.map((c) => c.id));
  const first = STARTER_SENTENCE_STRUCTURES[0];
  assert.equal(first.title, 'I want to + V1', 'First pattern should be I want to + V1');

  for (const s of STARTER_SENTENCE_STRUCTURES) {
    assert.ok(categoryIds.has(s.categoryId), `Unknown categoryId on ${s.title}`);
    assert.ok(s.banglaMeaning.trim().length > 0, `Missing Bangla meaning on ${s.title}`);
    assert.ok(s.explanationBangla.trim().length > 0, `Missing Bangla explanation on ${s.title}`);
    assert.ok(s.formula.trim().length > 0, `Missing formula on ${s.title}`);
    assert.equal(s.examples.length, 5, `Expected 5 practical examples for ${s.title}`);
    for (const ex of s.examples) {
      assert.ok(ex.english.trim().length > 0 && ex.bangla.trim().length > 0);
    }
    assert.ok(s.commonMistakes.length >= 1, `Expected common mistake note for ${s.title}`);

    const types = new Set(s.exercises.map((e) => e.practiceType));
    assert.ok(types.has('bn-to-en'), `Missing bn-to-en exercise for ${s.title}`);
    assert.ok(types.has('fill-blank'), `Missing fill-blank exercise for ${s.title}`);
    assert.ok(
      types.has('sentence-completion'),
      `Missing sentence-completion exercise for ${s.title}`
    );
    assert.ok(types.has('make-your-own'), `Missing make-your-own exercise for ${s.title}`);
  }
}

async function testPracticeEvaluatorRules() {
  const wantTo = STARTER_SENTENCE_STRUCTURES[0];
  const bnToEn = wantTo.exercises.find((e) => e.practiceType === 'bn-to-en')!;
  const fillBlank = wantTo.exercises.find((e) => e.practiceType === 'fill-blank')!;
  const completion = wantTo.exercises.find((e) => e.practiceType === 'sentence-completion')!;
  const makeOwn = wantTo.exercises.find((e) => e.practiceType === 'make-your-own')!;

  assert.equal(normalizeEnglishAnswer("I'm ready."), 'i am ready');
  assert.equal(normalizeEnglishAnswer("  I'd like to learn. "), 'i would like to learn');

  // Prompted regression example: আমি প্রতিদিন একটি নতুন ইংরেজি শব্দ শিখতে চাই।
  const okBn = evaluateStructureExercise(
    wantTo,
    bnToEn,
    'I want to learn a new English word every day.'
  );
  assert.equal(okBn.isCorrect, true);

  // Case, spacing, and punctuation tolerance
  const okSpacing = evaluateStructureExercise(
    wantTo,
    bnToEn,
    '   i want to   learn a new english word every day  '
  );
  assert.equal(okSpacing.isCorrect, true);

  // Natural grammatical & adverb placement variations with identical meaning
  const okFrontedTime = evaluateStructureExercise(
    wantTo,
    bnToEn,
    'Every day, I want to learn a new English word.'
  );
  assert.equal(okFrontedTime.isCorrect, true);

  const okWouldLike = evaluateStructureExercise(
    wantTo,
    bnToEn,
    "I'd like to learn one new English word daily."
  );
  assert.equal(okWouldLike.isCorrect, true);

  // Smart async evaluator with local offline fallback rejects wrong-meaning sentence
  const wrongMeaning = await evaluateStructureExerciseSmart(
    wantTo,
    bnToEn,
    'I want to buy a new car every day.',
    { useAi: false }
  );
  assert.equal(wrongMeaning.isCorrect, false);

  // Reject Bangla script cleanly
  const banglaAttempt = evaluateStructureExercise(wantTo, bnToEn, 'আমি ইংরেজি শিখতে চাই');
  assert.equal(banglaAttempt.isCorrect, false);
  assert.match(banglaAttempt.feedbackBangla, /ইংরেজি অক্ষরে/);

  // Catch common "-ing after want to" error
  const wantToIngTrap = evaluateStructureExercise(
    wantTo,
    makeOwn,
    'I want to learning spoken English today.'
  );
  assert.equal(wantToIngTrap.isCorrect, false);
  assert.match(wantToIngTrap.feedbackBangla, /-ing/);

  // Catch subject-verb agreement mistake on third-person singular
  const thirdPersonTrap = evaluateStructureExercise(
    wantTo,
    bnToEn,
    'He want to learn a new English word every day.'
  );
  assert.equal(thirdPersonTrap.isCorrect, false);
  assert.match(thirdPersonTrap.feedbackBangla, /wants to/);

  // Accept valid open-ended sentence using "want to + V1"
  const ownValid = evaluateStructureExercise(
    wantTo,
    makeOwn,
    'I want to visit Cox’s Bazar with my family.'
  );
  assert.equal(ownValid.isCorrect, true);

  // Fill blank supports either blank word or full sentence
  const blankWordOnly = evaluateStructureExercise(wantTo, fillBlank, fillBlank.expectedAnswer);
  assert.equal(blankWordOnly.isCorrect, true);

  // Sentence completion accepts natural multi-word completion
  const completionValid = evaluateStructureExercise(
    wantTo,
    completion,
    'I want to improve my English speaking every day'
  );
  assert.equal(completionValid.isCorrect, true);
}

function testProgressTrackingAndOverview() {
  let store: SentenceStructureProgressStore = {
    progressById: {},
    lastViewedStructureId: null,
  };

  const s1 = STARTER_SENTENCE_STRUCTURES[0];
  const s2 = STARTER_SENTENCE_STRUCTURES[1];

  store = recordStructurePracticeAttempt(store, s1.id, true);
  store = recordStructurePracticeAttempt(store, s1.id, false);
  store = recordStructurePracticeAttempt(store, s2.id, true);
  store = toggleStructureFavorite(store, s1.id);
  store = updateStructureStatus(store, s2.id, 'completed');

  const overview = computeSentenceProgressOverview(
    STARTER_SENTENCE_STRUCTURES,
    STARTER_SENTENCE_CATEGORIES,
    store
  );

  assert.equal(overview.totalStructures, STARTER_SENTENCE_STRUCTURES.length);
  assert.equal(overview.completedCount, 1);
  assert.equal(overview.learningCount, 1);
  assert.equal(overview.favoritesCount, 1);
  assert.equal(overview.totalAttempts, 3);
  assert.equal(overview.totalCorrect, 2);
  assert.equal(overview.accuracyPercent, 67);
  assert.equal(overview.categoryBreakdown.length, 14);
  assert.equal(overview.continueStructure?.id, s1.id);
}

async function testServerGeneratorsAndEvaluators() {
  assert.equal(isValidPatternInput('I want to + V1'), true);
  assert.equal(isValidPatternInput('I am going to + V1'), true);
  assert.equal(isValidPatternInput(''), false);

  const goingToSample = {
    title: 'I am going to + V1',
    banglaMeaning: 'আমি ... করতে যাচ্ছি / করার পরিকল্পনা করছি।',
    explanationBangla: 'ভবিষ্যতে আগে থেকেই ঠিক করা কোনো পরিকল্পনা বা সিদ্ধান্ত বোঝাতে ব্যবহৃত হয়।',
    formula: 'Subject + am / is / are + going to + V1 + Object.',
    difficulty: 'beginner',
    categorySlug: 'future-plans',
    usageNote: 'অপরিকল্পিত তাৎক্ষণিক সিদ্ধান্তে will আর আগে থেকে ঠিক করা পরিকল্পনায় going to বসে।',
    examples: [
      { english: 'I am going to start a new course next week.', bangla: 'আমি আগামী সপ্তাহে একটি নতুন কোর্স শুরু করতে যাচ্ছি।' },
      { english: 'She is going to visit Rajshahi tomorrow.', bangla: 'সে আগামীকাল রাজশাহী যেতে যাচ্ছে।' },
      { english: 'We are going to practice English together.', bangla: 'আমরা একসাথে ইংরেজি অনুশীলন করতে যাচ্ছি।' },
      { english: 'He is going to buy a new laptop.', bangla: 'সে একটি নতুন ল্যাপটপ কিনতে যাচ্ছে।' },
      { english: 'They are going to launch their project soon.', bangla: 'তারা শীঘ্রই তাদের প্রজেক্ট চালু করতে যাচ্ছে।' },
    ],
    commonMistakes: [
      {
        incorrect: 'I going to learn English.',
        correct: 'I am going to learn English.',
        explanationBangla: 'going to-এর আগে subject অনুযায়ী am/is/are বসাতে হবে।',
      },
      {
        incorrect: 'I am going to learning English.',
        correct: 'I am going to learn English.',
        explanationBangla: 'going to-এর পরে verb-এর মূল রূপ (V1) বসে।',
      },
      {
        incorrect: 'She are going to cook dinner.',
        correct: 'She is going to cook dinner.',
        explanationBangla: 'একবচন subject (She/He)-এর সাথে is বসে।',
      },
    ],
    exercises: [
      {
        practiceType: 'bn-to-en',
        promptEnglish: 'Translate into English:',
        promptBangla: 'আমি আগামীকাল একটি বই কিনতে যাচ্ছি।',
        hintBangla: 'I am going to buy...',
        expectedAnswer: 'I am going to buy a book tomorrow.',
        acceptedAnswers: ['Tomorrow, I am going to buy a book.'],
        explanationBangla: 'আগে থেকে ঠিক করা পরিকল্পনায় am going to + buy বসে।',
      },
      {
        practiceType: 'fill-blank',
        promptEnglish: 'I ______ call my friend tonight.',
        promptBangla: 'আজ রাতে আমি আমার বন্ধুকে ফোন করতে যাচ্ছি।',
        hintBangla: 'am going to',
        expectedAnswer: 'am going to',
        acceptedAnswers: ['I am going to call my friend tonight.'],
        explanationBangla: 'I-এর সাথে am going to ব্যবহৃত হয়।',
      },
      {
        practiceType: 'sentence-completion',
        promptEnglish: 'Next month, I am going to ______.',
        promptBangla: 'আগামী মাসে আমি ... করতে যাচ্ছি।',
        hintBangla: 'একটি V1 verb দিন।',
        expectedAnswer: 'Next month, I am going to join an English club.',
        acceptedAnswers: ['join an English club'],
        explanationBangla: 'going to-এর পর মূল verb বসবে।',
      },
      {
        practiceType: 'make-your-own',
        promptEnglish: 'Write your own sentence using "I am going to + V1".',
        promptBangla: 'আগামীকালের একটি পরিকল্পনা নিয়ে বাক্য লিখুন।',
        hintBangla: 'I am going to...',
        expectedAnswer: 'I am going to wake up early tomorrow.',
        acceptedAnswers: [],
        explanationBangla: 'am going to + V1 ব্যবহার করুন।',
      },
    ],
  };

  const validatedGoingTo = validateGeneratedStructurePayload(
    goingToSample,
    'I am going to + V1',
    STARTER_SENTENCE_CATEGORIES
  );
  assert.equal(validatedGoingTo.categorySlug, 'future-plans');
  assert.equal(validatedGoingTo.examples.length, 5);
  assert.equal(validatedGoingTo.commonMistakes.length, 3);
  assert.equal(validatedGoingTo.exercises.length, 4);

  // Ensure fewer than 3 common mistakes fails validation
  assert.throws(
    () =>
      validateGeneratedStructurePayload(
        { ...goingToSample, commonMistakes: goingToSample.commonMistakes.slice(0, 2) },
        'I am going to + V1',
        STARTER_SENTENCE_CATEGORIES
      ),
    /at least 3 required/
  );

  // Verify HTTP 405 on GET and 401 on unauthenticated POST
  const getStructureRes = createMockRes();
  await handleGenerateStructureRequest({ method: 'GET', headers: {} }, getStructureRes);
  assert.equal(getStructureRes.snapshot().statusCode, 405);

  const unauthStructureRes = createMockRes();
  await handleGenerateStructureRequest(
    { method: 'POST', headers: {}, body: { pattern: 'I want to + V1' } },
    unauthStructureRes
  );
  assert.equal(unauthStructureRes.snapshot().statusCode, 401);

  const getEvalRes = createMockRes();
  await handlePracticeEvaluateRequest({ method: 'GET', headers: {} }, getEvalRes);
  assert.equal(getEvalRes.snapshot().statusCode, 405);

  const unauthEvalRes = createMockRes();
  await handlePracticeEvaluateRequest(
    { method: 'POST', headers: {}, body: { practiceType: 'bn-to-en', structureTitle: 'I want to + V1', userAnswer: 'I want to learn' } },
    unauthEvalRes
  );
  assert.equal(unauthEvalRes.snapshot().statusCode, 401);

  const validEvalInput = validatePracticeEvaluationInput({
    practiceType: 'bn-to-en',
    structureTitle: 'I want to + V1',
    formula: 'Subject + want to + V1',
    banglaMeaning: 'আমি ... করতে চাই।',
    promptEnglish: 'Translate:',
    promptBangla: 'আমি প্রতিদিন একটি নতুন ইংরেজি শব্দ শিখতে চাই।',
    expectedAnswer: 'I want to learn a new English word every day.',
    acceptedAnswers: [],
    userAnswer: 'Every day I want to learn a new English word.',
  });
  assert.equal(validEvalInput.ok, true);

  const normalizedModel = normalizeEvaluationModelOutput(
    {
      isCorrect: true,
      feedbackBangla: 'দারুণ হয়েছে!',
      explanationBangla: 'অর্থ ও ব্যাকরণ দুটোই ঠিক আছে।',
      correctedExample: '',
    },
    'I want to learn a new English word every day.'
  );
  assert.equal(normalizedModel.isCorrect, true);
}

function testSsrRenderViews() {
  const emptyProgress: SentenceStructureProgressStore = {
    progressById: {},
    lastViewedStructureId: null,
  };

  const viewHtml = renderToStaticMarkup(
    React.createElement(SentenceStructuresView, {
      categories: STARTER_SENTENCE_CATEGORIES,
      structures: STARTER_SENTENCE_STRUCTURES,
      progressStore: emptyProgress,
      canManageContent: true,
      onSelectStructureForTracking: () => {},
      onUpdateStatus: () => {},
      onToggleFavorite: () => {},
      onRecordPracticeAttempt: () => {},
      onCopy: () => {},
    })
  );

  assert.match(viewHtml, /Sentence Structures/);
  assert.match(viewHtml, /Structure 1 of 14/);
  assert.match(viewHtml, /I want to \+ V1/);
  assert.match(viewHtml, /Previous/);
  assert.match(viewHtml, /Next/);
  assert.match(viewHtml, /Basic Sentence Patterns/);
  assert.match(viewHtml, /Conditional Sentences/);
  assert.match(viewHtml, /Examples \(5\)/);
  assert.match(viewHtml, /Mistakes/);
  assert.match(viewHtml, /Practice/);
  // Confirm one-at-a-time rendering: Structure #02's full examples should NOT render simultaneously with #01
  assert.doesNotMatch(viewHtml, /He is very good at solving math problems\./);

  // Confirm learner's saved position is restored when re-opening Sentence Structures
  const resumedProgress: SentenceStructureProgressStore = {
    progressById: {},
    lastViewedStructureId: STARTER_SENTENCE_STRUCTURES[2].id,
  };
  const resumedHtml = renderToStaticMarkup(
    React.createElement(SentenceStructuresView, {
      categories: STARTER_SENTENCE_CATEGORIES,
      structures: STARTER_SENTENCE_STRUCTURES,
      progressStore: resumedProgress,
      canManageContent: false,
      onSelectStructureForTracking: () => {},
      onUpdateStatus: () => {},
      onToggleFavorite: () => {},
      onRecordPracticeAttempt: () => {},
      onCopy: () => {},
    })
  );
  assert.match(resumedHtml, /Structure 3 of 14/);

  const adminHtml = renderToStaticMarkup(
    React.createElement(AdminSentenceStructuresManager, {
      categories: STARTER_SENTENCE_CATEGORIES,
      structures: STARTER_SENTENCE_STRUCTURES,
      tablesMissing: false,
      setupStatus: null,
      onVerifySetup: async () => null,
      onSeedStarterData: async () => {},
      onSaveCategory: async () => {},
      onDeleteCategory: async () => {},
      onSaveStructure: async () => {},
      onDeleteStructure: async () => {},
      onShowToast: () => {},
    })
  );
  assert.match(adminHtml, /Add New Sentence Structure with AI/);
  assert.match(adminHtml, /Generate with AI/);
  assert.doesNotMatch(adminHtml, /Add Sentence Structure/);
  assert.doesNotMatch(adminHtml, /Create Sentence Structure/);

  const sidebarHtml = renderToStaticMarkup(
    React.createElement(Sidebar, {
      currentPage: 'sentence-structures',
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

  assert.match(sidebarHtml, /Sentence Structures/);
  assert.match(sidebarHtml, /Vocabulary Library/);
}

async function runAll() {
  testStarterDatasetCompleteness();
  await testPracticeEvaluatorRules();
  testProgressTrackingAndOverview();
  await testServerGeneratorsAndEvaluators();
  testSsrRenderViews();
  console.log('Sentence Structures Phase 3 Improvement regression checks passed.');
}

runAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
