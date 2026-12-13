import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { SAMPLE_LESSON_1_1 } from '../data/sampleLesson';
import {
  STARTER_SENTENCE_CATEGORIES,
  STARTER_SENTENCE_STRUCTURES,
} from '../data/sampleSentenceStructures';
import { Lesson, PartRecord } from '../types/vocab';
import {
  SentenceStructure,
  SentenceStructureProgressStore,
} from '../types/sentenceStructures';
import { groupLessonsIntoParts } from './numbering';
import {
  applyPersonalProgressToLessons,
  DEFAULT_CURRICULUM_CACHE_TTL_MS,
  isCurriculumCacheFresh,
  PersonalProgressStore,
} from './personalProgress';
import {
  computeSentenceProgressOverview,
  DEFAULT_SENTENCE_CACHE_TTL_MS,
  isSentenceCacheFresh,
} from './sentenceProgress';
import { evaluateStructureExerciseSmart } from './sentenceEvaluator';
import { buildDailyRevisionQueue } from './spacedRepetition';
import { DEFAULT_ACTIVITY, DEFAULT_SETTINGS } from './storage';

function buildScaledLessons(lessonCount: number, lessonsPerPart = 5): {
  lessons: Lesson[];
  partRecords: PartRecord[];
  progress: PersonalProgressStore;
} {
  const lessons: Lesson[] = [];
  const partMap = new Map<number, PartRecord>();
  const lessonProgressByKey: PersonalProgressStore['lessonProgressByKey'] = {};
  const wordProgressByKey: PersonalProgressStore['wordProgressByKey'] = {};

  for (let i = 0; i < lessonCount; i++) {
    const partNumber = Math.floor(i / lessonsPerPart) + 1;
    const lessonIndexInPart = (i % lessonsPerPart) + 1;
    const lessonCode = `${partNumber}.${lessonIndexInPart}`;
    const lessonId = `scale_lesson_${i + 1}`;

    if (!partMap.has(partNumber)) {
      partMap.set(partNumber, {
        id: `scale_part_${partNumber}`,
        partNumber,
        title: `Part ${partNumber}`,
        description: `Scaled vocabulary part ${partNumber}`,
      });
    }

    const words = SAMPLE_LESSON_1_1.words.map((w, wIdx) => {
      const wordId = `scale_word_${i + 1}_${wIdx + 1}`;
      const wordText = `${w.word}_${i + 1}_${wIdx + 1}`;
      if ((i + wIdx) % 7 === 0) {
        wordProgressByKey[wordId] = {
          isFavorite: (i + wIdx) % 14 === 0,
          revisionStatus: wIdx % 2 === 0 ? 'known' : 'difficult',
          reviewCount: 2,
          correctCount: 1,
          incorrectCount: wIdx % 2,
          difficultCount: wIdx % 2,
        };
      }
      return {
        ...w,
        id: wordId,
        word: wordText,
      };
    });

    if (i % 3 === 0) {
      lessonProgressByKey[lessonId] = {
        completed: true,
        completedAt: '2026-11-01T10:00:00.000Z',
        storyCompleted: i % 6 === 0,
      };
    }

    lessons.push({
      ...SAMPLE_LESSON_1_1,
      id: lessonId,
      partNumber,
      lessonIndexInPart,
      lessonCode,
      title: `Scaled Lesson ${lessonCode}`,
      words,
    });
  }

  return {
    lessons,
    partRecords: Array.from(partMap.values()),
    progress: {
      seededFromLegacy: true,
      lessonProgressByKey,
      wordProgressByKey,
      settings: { ...DEFAULT_SETTINGS },
      activity: { ...DEFAULT_ACTIVITY },
    },
  };
}

function buildScaledStructures(count: number): {
  structures: SentenceStructure[];
  store: SentenceStructureProgressStore;
} {
  const structures: SentenceStructure[] = [];
  const progressById: SentenceStructureProgressStore['progressById'] = {};

  for (let i = 0; i < count; i++) {
    const template = STARTER_SENTENCE_STRUCTURES[i % STARTER_SENTENCE_STRUCTURES.length];
    const id = `scale_struct_${i + 1}`;
    const category =
      STARTER_SENTENCE_CATEGORIES[i % STARTER_SENTENCE_CATEGORIES.length];

    if (i % 2 === 0) {
      progressById[id] = {
        status: i % 4 === 0 ? 'completed' : 'learning',
        isFavorite: i % 10 === 0,
        attempts: 3,
        correctCount: 2,
      };
    }

    structures.push({
      ...template,
      id,
      structureNumber: i + 1,
      categoryId: category.id,
      title: `${template.title} #${i + 1}`,
    });
  }

  return {
    structures,
    store: {
      progressById,
      lastViewedStructureId: structures[0]?.id ?? null,
    },
  };
}

async function testScalePerformance() {
  // 350 lessons * 10 words = 3,500 words across 70 parts
  const { lessons, partRecords, progress } = buildScaledLessons(350, 5);
  const totalWords = lessons.reduce((sum, l) => sum + l.words.length, 0);
  assert.equal(lessons.length, 350);
  assert.equal(partRecords.length, 70);
  assert.equal(totalWords, 3500);

  const t0 = performance.now();
  const hydrated = applyPersonalProgressToLessons(lessons, progress);
  const parts = groupLessonsIntoParts(hydrated, 5, partRecords);
  const revisionQueue = buildDailyRevisionQueue(hydrated, 20);
  const vocabDurationMs = performance.now() - t0;

  assert.equal(parts.length, 70);
  assert.equal(revisionQueue.length, 20);
  assert.ok(
    vocabDurationMs < 250,
    `Expected 3,500-word curriculum hydration/grouping/queue under 250ms, took ${vocabDurationMs.toFixed(1)}ms`
  );

  // 320 sentence structures across starter categories
  const { structures, store } = buildScaledStructures(320);
  assert.equal(structures.length, 320);

  const t1 = performance.now();
  const overview = computeSentenceProgressOverview(
    structures,
    STARTER_SENTENCE_CATEGORIES,
    store
  );
  const structDurationMs = performance.now() - t1;

  assert.equal(overview.totalStructures, 320);
  assert.equal(overview.completedCount, 80);
  assert.equal(overview.learningCount, 80);
  assert.ok(
    structDurationMs < 250,
    `Expected 320-structure progress computation under 250ms, took ${structDurationMs.toFixed(1)}ms`
  );

  // Smart sentence evaluation remains fast & deterministic without network
  const baseStruct = STARTER_SENTENCE_STRUCTURES[0];
  const bnToEn = baseStruct.exercises.find((e) => e.practiceType === 'bn-to-en')!;
  const evalRes = await evaluateStructureExerciseSmart(
    baseStruct,
    bnToEn,
    bnToEn.expectedAnswer,
    { useAi: false }
  );
  assert.equal(evalRes.isCorrect, true);
}

function testCacheFreshnessHelpers() {
  const nowIso = new Date().toISOString();
  const staleIso = new Date(
    Date.now() - DEFAULT_CURRICULUM_CACHE_TTL_MS - 10_000
  ).toISOString();

  assert.equal(isCurriculumCacheFresh(null), false);
  assert.equal(
    isCurriculumCacheFresh({
      version: 2,
      cachedAt: nowIso,
      parts: [],
      lessons: [SAMPLE_LESSON_1_1],
    }),
    true
  );
  assert.equal(
    isCurriculumCacheFresh({
      version: 2,
      cachedAt: staleIso,
      parts: [],
      lessons: [SAMPLE_LESSON_1_1],
    }),
    false
  );

  const sentenceStaleIso = new Date(
    Date.now() - DEFAULT_SENTENCE_CACHE_TTL_MS - 10_000
  ).toISOString();
  assert.equal(isSentenceCacheFresh(null), false);
  assert.equal(
    isSentenceCacheFresh({
      version: 2,
      cachedAt: nowIso,
      categories: STARTER_SENTENCE_CATEGORIES,
      structures: STARTER_SENTENCE_STRUCTURES,
    }),
    true
  );
  assert.equal(
    isSentenceCacheFresh({
      version: 2,
      cachedAt: sentenceStaleIso,
      categories: STARTER_SENTENCE_CATEGORIES,
      structures: STARTER_SENTENCE_STRUCTURES,
    }),
    false
  );
}

function testStaticArchitectureAndMobileGuards() {
  const root = process.cwd();

  const sidebarSrc = fs.readFileSync(path.join(root, 'src/components/Sidebar.tsx'), 'utf8');
  assert.match(sidebarSrc, /fixed bottom-0/, 'Sidebar must provide fixed mobile bottom navigation');
  assert.match(sidebarSrc, /min-h-\[44px\]/, 'Sidebar must enforce 44px mobile touch targets');

  const vocabCardSrc = fs.readFileSync(path.join(root, 'src/components/VocabularyCard.tsx'), 'utf8');
  assert.match(vocabCardSrc, /grid-cols-2 sm:inline-flex/, 'VocabularyCard must use compact 2-col audio layout on mobile');
  assert.match(vocabCardSrc, /min-w-\[44px\] min-h-\[44px\]/, 'VocabularyCard icon actions must meet 44px touch target');

  const wordModalSrc = fs.readFileSync(path.join(root, 'src/components/WordDetailModal.tsx'), 'utf8');
  assert.equal(wordModalSrc.includes('min-h-[30px]'), false, 'WordDetailModal must not have undersized 30px mobile targets');
  assert.match(wordModalSrc, /min-h-\[44px\]/, 'WordDetailModal must enforce 44px mobile touch targets');

  const lessonDetailSrc = fs.readFileSync(path.join(root, 'src/pages/LessonDetailView.tsx'), 'utf8');
  assert.equal(lessonDetailSrc.includes('Audio Check'), false, 'LessonDetailView must not render redundant Audio Check section');
  assert.match(lessonDetailSrc, /scroll-mt-16 lg:scroll-mt-6/, 'LessonDetailView study card must offset sticky mobile header');
  assert.match(lessonDetailSrc, /prefers-reduced-motion: reduce/, 'LessonDetailView must respect reduced-motion scroll preference');
  assert.match(lessonDetailSrc, /scrollIntoView\(\{ behavior, block: 'start' \}\)/, 'LessonDetailView must scroll card to top on navigation');

  const quizSrc = fs.readFileSync(path.join(root, 'src/pages/QuizView.tsx'), 'utf8');
  assert.match(quizSrc, /scroll-mt-16 lg:scroll-mt-6/, 'QuizView must offset sticky mobile header when advancing questions');

  const sentenceSrc = fs.readFileSync(path.join(root, 'src/pages/SentenceStructuresView.tsx'), 'utf8');
  assert.match(sentenceSrc, /scroll-mt-16 lg:scroll-mt-6/, 'SentenceStructuresView must offset sticky mobile header');
  assert.match(sentenceSrc, /prefers-reduced-motion: reduce/, 'SentenceStructuresView must respect reduced-motion preference');

  const indexCssSrc = fs.readFileSync(path.join(root, 'src/index.css'), 'utf8');
  assert.match(indexCssSrc, /prefers-reduced-motion: reduce[\s\S]*scroll-behavior: auto !important/, 'index.css must disable smooth scrolling under prefers-reduced-motion');

  const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const lazyImports = appSrc.match(/lazy\(\(\)\s*=>/g) || [];
  assert.ok(
    lazyImports.length >= 14,
    `Expected React.lazy code splitting for major views, found ${lazyImports.length}`
  );
  assert.match(appSrc, /<Suspense\b/, 'App.tsx must wrap lazy routes in Suspense');
  assert.match(
    appSrc,
    /inFlightVocabSyncRef|inFlightSentenceSyncRef/,
    'App.tsx must guard against duplicate concurrent Supabase fetches'
  );
  assert.match(appSrc, /flushUserCloudProgressKeepalive/, 'App.tsx must flush progress with keepalive on tab/browser close');
  assert.match(appSrc, /pagehide/, 'App.tsx must listen to pagehide for mobile browser restarts');

  const vercelJson = JSON.parse(
    fs.readFileSync(path.join(root, 'vercel.json'), 'utf8')
  ) as { rewrites?: Array<{ source?: string; destination?: string }> };
  const apiRewrite = (vercelJson.rewrites || []).find(
    (r) => typeof r.source === 'string' && r.source.includes('/api/')
  );
  assert.ok(
    !apiRewrite || apiRewrite.destination !== '/index.html',
    'vercel.json must never rewrite /api/* to index.html'
  );

  const serverSrc = fs.readFileSync(path.join(root, 'server.ts'), 'utf8');
  assert.match(serverSrc, /\/api\/admin\/generate-vocab/);
  assert.match(serverSrc, /\/api\/practice-studio\/generate/);

  const indexSqlPath = path.join(root, 'supabase/migrations/004_performance_indexes.sql');
  assert.ok(fs.existsSync(indexSqlPath), 'Expected 004_performance_indexes.sql migration to exist');
  const indexSql = fs.readFileSync(indexSqlPath, 'utf8');
  assert.match(indexSql, /CREATE INDEX IF NOT EXISTS/i);
}

async function run() {
  await testScalePerformance();
  testCacheFreshnessHelpers();
  testStaticArchitectureAndMobileGuards();
  console.log('Performance & mobile-first regression checks passed.');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
