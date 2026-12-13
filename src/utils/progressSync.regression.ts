import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SAMPLE_LESSON_1_1 } from '../data/sampleLesson';
import { VocabularyCard } from '../components/VocabularyCard';
import { WordDetailModal } from '../components/WordDetailModal';
import { LessonDetailView } from '../pages/LessonDetailView';
import { SettingsView } from '../pages/SettingsView';
import { buildKeepaliveProgressRequest, flushUserCloudProgressKeepalive } from '../services/supabaseProgressService';
import { Lesson } from '../types/vocab';
import {
  applyPersonalProgressToLessons,
  clearPersonalProgress,
  createDefaultPersonalProgress,
  getLessonProgressKeys,
  hasMeaningfulPersonalProgress,
  loadCloudSyncMeta,
  loadPersonalProgress,
  markCloudProgressDirty,
  markCloudProgressSynced,
  mergePersonalProgress,
  PersonalProgressStore,
  savePersonalProgress,
} from './personalProgress';
import { createEmptySentenceProgressStore } from './sentenceProgress';
import { createEmptyPracticeStudioProgress } from './practiceStudioProgress';
import { playPronunciation, MinimalVoiceInfo, stopSpeech } from './speech';

function createMemoryLocalStorage() {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    key: (idx: number) => Array.from(store.keys())[idx] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
  };
}

function buildTestLesson(): Lesson {
  const words = Array.from({ length: 10 }, (_, idx) => ({
    ...SAMPLE_LESSON_1_1.words[idx % SAMPLE_LESSON_1_1.words.length],
    id: `sync_word_${idx + 1}`,
    sourceNumber: idx + 1,
    word: `word${idx + 1}`,
    banglaMeaning: `অর্থ ${idx + 1}`,
    exampleSentence: `Sentence ${idx + 1}`,
    banglaTranslation: `অনুবাদ ${idx + 1}`,
    isFavorite: false,
    revisionStatus: 'new' as const,
    reviewCount: 0,
    correctCount: 0,
    incorrectCount: 0,
    difficultCount: 0,
  }));

  return {
    ...SAMPLE_LESSON_1_1,
    id: 'lesson_sync_1',
    lessonCode: '1.1',
    words,
    completed: false,
    storyCompleted: false,
  };
}

function withMockStorage(run: (storage: ReturnType<typeof createMemoryLocalStorage>) => void) {
  const prevStorage = (globalThis as any).localStorage;
  const mem = createMemoryLocalStorage();
  (globalThis as any).localStorage = mem;
  try {
    run(mem);
  } finally {
    if (prevStorage === undefined) {
      delete (globalThis as any).localStorage;
    } else {
      (globalThis as any).localStorage = prevStorage;
    }
  }
}

// Scenario 1: Complete a lesson and reload the page
function testScenario1_CompleteLessonAndReload() {
  withMockStorage(() => {
    const userId = 'user-scenario-1';
    const lesson = buildTestLesson();
    const completedAt = '2026-12-10T10:00:00.000Z';

    const progress = createDefaultPersonalProgress();
    for (const k of getLessonProgressKeys(lesson)) {
      progress.lessonProgressByKey[k] = {
        completed: true,
        completedAt,
        completedUpdatedAt: completedAt,
        currentWordIndex: 9,
        currentWordUpdatedAt: completedAt,
        viewedWordIds: lesson.words.map((w) => w.id),
        lastStudiedAt: completedAt,
      };
    }
    progress.updatedAt = completedAt;

    savePersonalProgress(progress, userId);

    // Simulated reload: fresh read from scoped storage + hydrate lesson array
    const reloaded = loadPersonalProgress(userId);
    const [hydratedLesson] = applyPersonalProgressToLessons([lesson], reloaded);

    assert.equal(hydratedLesson.completed, true);
    assert.equal(hydratedLesson.completedAt, completedAt);
    assert.equal(hydratedLesson.currentWordIndex, 9);
    assert.equal(hydratedLesson.viewedWordIds?.length, 10);
  });
}

// Scenario 2: Complete a lesson, close the browser, and reopen it (keepalive flush + reopen restore)
function testScenario2_CloseBrowserKeepaliveAndReopen() {
  withMockStorage(() => {
    const userId = 'user-scenario-2';
    const lesson = buildTestLesson();
    const nowIso = '2026-12-10T11:30:00.000Z';

    const progress = createDefaultPersonalProgress();
    for (const k of getLessonProgressKeys(lesson)) {
      progress.lessonProgressByKey[k] = {
        completed: true,
        completedAt: nowIso,
        completedUpdatedAt: nowIso,
        currentWordIndex: 4,
        currentWordUpdatedAt: nowIso,
        viewedWordIds: ['sync_word_1', 'sync_word_2', 'sync_word_3', 'sync_word_4', 'sync_word_5'],
      };
    }
    progress.updatedAt = nowIso;

    savePersonalProgress(progress, userId);
    markCloudProgressDirty(userId, nowIso);
    assert.equal(loadCloudSyncMeta(userId).dirty, true);

    // Verify keepalive request targets Supabase REST endpoint with JWT Bearer & merge-duplicates Prefer header
    const req = buildKeepaliveProgressRequest(
      userId,
      {
        vocabProgress: progress,
        sentenceProgress: createEmptySentenceProgressStore(),
        practiceStudioProgress: createEmptyPracticeStudioProgress(),
      },
      'jwt-access-token',
      { origin: 'https://example.supabase.co', anonKey: 'anon-public-key' }
    );
    assert.ok(req, 'Expected keepalive request to be constructed');
    assert.equal(
      req.url,
      'https://example.supabase.co/rest/v1/user_learning_progress?on_conflict=user_id'
    );
    assert.equal(req.init.keepalive, true);
    assert.equal(req.init.method, 'POST');
    const headers = req.init.headers as Record<string, string>;
    assert.equal(headers.Authorization, 'Bearer jwt-access-token');
    assert.equal(headers.apikey, 'anon-public-key');
    assert.equal(headers.Prefer, 'resolution=merge-duplicates,return=minimal');

    // Verify >60KB keepalive body limit guard prevents silent browser rejection
    const oversized = createDefaultPersonalProgress();
    for (let i = 0; i < 650; i++) {
      oversized.lessonProgressByKey[`lesson_bulk_${i}`] = {
        completed: true,
        completedAt: nowIso,
        completedUpdatedAt: nowIso,
        viewedWordIds: ['w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'w7', 'w8'],
      };
    }
    const oversizedReq = buildKeepaliveProgressRequest(
      userId,
      {
        vocabProgress: oversized,
        sentenceProgress: createEmptySentenceProgressStore(),
        practiceStudioProgress: createEmptyPracticeStudioProgress(),
      },
      'jwt-access-token',
      { origin: 'https://example.supabase.co', anonKey: 'anon-public-key' }
    );
    assert.equal(oversizedReq, null, 'Payloads > 60KB must skip keepalive to respect browser limits');

    // Reopen browser: cloud snapshot merges cleanly and marks meta synced
    const reopenedLocal = loadPersonalProgress(userId);
    const mergedAfterReopen = mergePersonalProgress(progress, reopenedLocal);
    markCloudProgressSynced(userId, nowIso);
    assert.equal(loadCloudSyncMeta(userId).dirty, false);
    assert.equal(mergedAfterReopen.lessonProgressByKey[lesson.id]?.completed, true);
    assert.equal(mergedAfterReopen.lessonProgressByKey[lesson.id]?.currentWordIndex, 4);

    // Ensure flushUserCloudProgressKeepalive returns false safely when Supabase env is unconfigured
    assert.equal(
      flushUserCloudProgressKeepalive(
        userId,
        {
          vocabProgress: progress,
          sentenceProgress: createEmptySentenceProgressStore(),
          practiceStudioProgress: createEmptyPracticeStudioProgress(),
        },
        'jwt-access-token'
      ),
      false
    );
  });
}

// Scenario 3: Log out and log in again
function testScenario3_LogoutAndReLogin() {
  withMockStorage(() => {
    const userId = 'user-scenario-3';
    const lesson = buildTestLesson();
    const t1 = '2026-12-10T09:00:00.000Z';

    const cloudSnapshot = createDefaultPersonalProgress();
    cloudSnapshot.lessonProgressByKey[lesson.id] = {
      completed: true,
      completedAt: t1,
      completedUpdatedAt: t1,
      currentWordIndex: 7,
      currentWordUpdatedAt: t1,
    };
    cloudSnapshot.updatedAt = t1;

    savePersonalProgress(cloudSnapshot, userId);
    markCloudProgressSynced(userId, t1);

    // Logout clears scoped personal cache and cloud sync metadata
    const cleared = clearPersonalProgress(userId);
    assert.equal(hasMeaningfulPersonalProgress(cleared), false);
    assert.equal(loadCloudSyncMeta(userId).dirty, false);
    assert.equal(loadCloudSyncMeta(userId).lastSyncedServerUpdatedAt, null);

    // Log back in: local empty store merges with Supabase cloud snapshot
    const freshLocalAfterLogin = loadPersonalProgress(userId);
    const restored = mergePersonalProgress(cloudSnapshot, freshLocalAfterLogin);
    const [restoredLesson] = applyPersonalProgressToLessons([lesson], restored);
    assert.equal(restoredLesson.completed, true);
    assert.equal(restoredLesson.currentWordIndex, 7);
  });
}

// Scenario 4: Open application on another device or browser (timestamp-aware conflict resolution)
function testScenario4_MultiDeviceConflictResolution() {
  const lesson = buildTestLesson();

  // Bare visit (`completed: false`, only `lastStudiedAt`) must NOT be treated as meaningful progress
  const bareVisit = createDefaultPersonalProgress();
  bareVisit.lessonProgressByKey[lesson.id] = {
    completed: false,
    lastStudiedAt: '2026-12-11T12:00:00.000Z',
  };
  assert.equal(hasMeaningfulPersonalProgress(bareVisit), false);

  // Case A: Device A studied up to word index 2 (`completed: false`, no explicit `completedUpdatedAt`),
  // while Device B completed it. Device B completion MUST win even if Device A has a newer `lastStudiedAt`.
  const deviceACache = createDefaultPersonalProgress();
  deviceACache.lessonProgressByKey[lesson.id] = {
    completed: false,
    lastStudiedAt: '2026-12-11T12:00:00.000Z',
    currentWordIndex: 2,
    currentWordUpdatedAt: '2026-12-11T11:50:00.000Z',
    viewedWordIds: ['sync_word_1', 'sync_word_2', 'sync_word_3'],
  };
  assert.equal(hasMeaningfulPersonalProgress(deviceACache), true);

  const deviceBCloud = createDefaultPersonalProgress();
  deviceBCloud.lessonProgressByKey[lesson.id] = {
    completed: true,
    completedAt: '2026-12-11T10:00:00.000Z',
    completedUpdatedAt: '2026-12-11T10:00:00.000Z',
    currentWordIndex: 9,
    currentWordUpdatedAt: '2026-12-11T10:05:00.000Z',
    viewedWordIds: ['sync_word_9', 'sync_word_10'],
  };

  const mergedFromB = mergePersonalProgress(deviceBCloud, deviceACache);
  assert.equal(mergedFromB.lessonProgressByKey[lesson.id]?.completed, true);
  assert.equal(mergedFromB.lessonProgressByKey[lesson.id]?.currentWordIndex, 2);
  assert.equal(mergedFromB.lessonProgressByKey[lesson.id]?.viewedWordIds?.includes('sync_word_10'), true);
  assert.equal(mergedFromB.lessonProgressByKey[lesson.id]?.viewedWordIds?.includes('sync_word_3'), true);

  // Case B: Intentional newer toggle-off on Device B (`completed: false` with newer `completedUpdatedAt`)
  const olderCompletion = createDefaultPersonalProgress();
  olderCompletion.lessonProgressByKey[lesson.id] = {
    completed: true,
    completedAt: '2026-12-11T08:00:00.000Z',
    completedUpdatedAt: '2026-12-11T08:00:00.000Z',
  };
  const newerToggleOff = createDefaultPersonalProgress();
  newerToggleOff.lessonProgressByKey[lesson.id] = {
    completed: false,
    completedUpdatedAt: '2026-12-11T09:00:00.000Z',
  };
  const mergedToggleOff = mergePersonalProgress(newerToggleOff, olderCompletion);
  assert.equal(mergedToggleOff.lessonProgressByKey[lesson.id]?.completed, false);
  assert.equal(
    mergedToggleOff.lessonProgressByKey[lesson.id]?.completedUpdatedAt,
    '2026-12-11T09:00:00.000Z'
  );

  // Verify supabaseProgressService checks expectedServerUpdatedAt and invokes mergeWithCloud
  const serviceSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/services/supabaseProgressService.ts'),
    'utf8'
  );
  assert.match(serviceSrc, /serverTs !== options\.expectedServerUpdatedAt/);
  assert.match(serviceSrc, /options\.mergeWithCloud\(latestCheck\.data, payload\)/);
}

// Scenario 5: Navigate Next and Previous repeatedly & scroll card into top view
function testScenario5_NextPreviousCardScrollAndCompletion() {
  const root = process.cwd();
  const lessonDetailSrc = fs.readFileSync(path.join(root, 'src/pages/LessonDetailView.tsx'), 'utf8');

  // Scroll helper checks prefers-reduced-motion and aligns top of card with sticky offset
  assert.match(lessonDetailSrc, /studyCardSectionRef/);
  assert.match(lessonDetailSrc, /className="scroll-mt-16 lg:scroll-mt-6"/);
  assert.match(lessonDetailSrc, /prefersReducedMotion\(\) \? 'auto' : 'smooth'/);
  assert.match(lessonDetailSrc, /targetEl\.scrollIntoView\(\{ behavior, block: 'start' \}\)/);

  // Verify Next, Previous, and Finish Lesson all invoke scrollStudyCardToTop + onWordProgressChange
  assert.match(lessonDetailSrc, /const handlePreviousWord =[\s\S]*scrollStudyCardToTop\(\)/);
  assert.match(lessonDetailSrc, /const handleNextWord =[\s\S]*onEnsureCompleted\?\.\(lesson\.id\)[\s\S]*scrollStudyCardToTop\(\)/);
  assert.match(lessonDetailSrc, /const handleRestartLessonWords =[\s\S]*scrollStudyCardToTop\(\)/);

  // Verify last word button shows "Finish Lesson" and renders resumed card index cleanly
  const lastWordLesson: Lesson = {
    ...buildTestLesson(),
    currentWordIndex: 9,
  };
  const lastWordHtml = renderToStaticMarkup(
    React.createElement(LessonDetailView, {
      lesson: lastWordLesson,
      prevLesson: null,
      nextLesson: null,
      canManageContent: false,
      onBack: () => {},
      onOpenLesson: () => {},
      onEditLesson: () => {},
      onDeleteLesson: () => {},
      onToggleComplete: () => {},
      onEnsureCompleted: () => {},
      onWordProgressChange: () => {},
      onToggleFavoriteWord: () => {},
      onStartLessonRevision: () => {},
      onCopy: () => {},
    })
  );
  assert.match(lastWordHtml, /Word 10 of 10/);
  assert.match(lastWordHtml, /Finish Lesson/);
  assert.match(lastWordHtml, /Previous/);
}

// Scenario 6: Progress restoration after a network interruption
function testScenario6_NetworkInterruptionSafety() {
  withMockStorage(() => {
    const userId = 'user-scenario-6';
    const lesson = buildTestLesson();
    const offlineCompletionTime = '2026-12-12T08:15:00.000Z';

    // While offline/network-failed, user completes a lesson locally
    const offlineLocal = createDefaultPersonalProgress();
    offlineLocal.lessonProgressByKey[lesson.id] = {
      completed: true,
      completedAt: offlineCompletionTime,
      completedUpdatedAt: offlineCompletionTime,
      currentWordIndex: 9,
      currentWordUpdatedAt: offlineCompletionTime,
    };
    offlineLocal.updatedAt = offlineCompletionTime;
    savePersonalProgress(offlineLocal, userId);
    markCloudProgressDirty(userId, offlineCompletionTime);

    // Server already had another earlier completed lesson (`lesson_sync_2`) before network drop
    const serverBeforeDrop = createDefaultPersonalProgress();
    serverBeforeDrop.lessonProgressByKey['lesson_sync_2'] = {
      completed: true,
      completedAt: '2026-12-11T10:00:00.000Z',
      completedUpdatedAt: '2026-12-11T10:00:00.000Z',
    };

    // App.tsx invariant: on cloud error during hydration, hydratedCloudUserIdRef MUST stay null
    // so offline writes cannot overwrite serverBeforeDrop until re-hydration succeeds.
    const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
    assert.match(
      appSrc,
      /\} else \{\s*\/\/ CRITICAL: Never mark hydrated on error[\s\S]*hydratedCloudUserIdRef\.current = null;/
    );
    assert.match(
      appSrc,
      /if \(hydratedCloudUserIdRef\.current !== targetUserId\)[\s\S]*hydrateAndSyncUserProgress\(targetUserId\)/
    );

    // When connection returns, merge preserves BOTH server's earlier completed lesson and offline completion
    const reconnected = mergePersonalProgress(serverBeforeDrop, loadPersonalProgress(userId));
    assert.equal(reconnected.lessonProgressByKey[lesson.id]?.completed, true);
    assert.equal(reconnected.lessonProgressByKey['lesson_sync_2']?.completed, true);

    // SettingsView surfaces retry UI when sync encounters an error
    const settingsHtml = renderToStaticMarkup(
      React.createElement(SettingsView, {
        storeData: {
          version: 1,
          lessons: [lesson],
          settings: reconnected.settings,
          activity: reconnected.activity,
        },
        supabaseConfigured: true,
        isAdmin: false,
        adminEmail: null,
        isAuthenticated: true,
        userEmail: 'learner@example.com',
        emailVerified: true,
        syncing: false,
        cloudProgressStatus: 'error',
        cloudProgressSyncing: false,
        cloudProgressError: 'Network timeout while restoring progress.',
        cloudLastSyncedAt: null,
        onRetryCloudProgressSync: async () => undefined,
        onVerifyDatabaseSetup: async () => null,
        onRefreshSupabase: async () => undefined,
        onOpenAdminLogin: () => {},
        onOpenAdminDashboard: () => {},
        onUpdateSettings: () => {},
        onImportBackup: () => {},
        onRestoreSample: () => {},
        onRequestDeleteAll: () => {},
        onShowToast: () => {},
      })
    );
    assert.match(settingsHtml, /Cloud Progress Sync:/);
    assert.match(settingsHtml, /Network timeout while restoring progress\./);
    assert.match(settingsHtml, /Sync Progress Now/);
  });
}

// Scenario 7: Verify pronunciation playback
async function testScenario7_PronunciationControlsAndPlayback() {
  const lesson = buildTestLesson();
  const cardHtml = renderToStaticMarkup(
    React.createElement(VocabularyCard, {
      word: lesson.words[0],
      wordNumber: 1,
      totalWords: 10,
      onToggleFavorite: () => {},
      onCopy: () => {},
    })
  );

  assert.match(cardHtml, /aria-label="British Pronunciation"/);
  assert.match(cardHtml, /aria-label="American Pronunciation"/);
  assert.match(cardHtml, /🇬🇧 British/);
  assert.match(cardHtml, /🇺🇸 American/);
  assert.equal(cardHtml.includes('Audio Check'), false);

  const voices: MinimalVoiceInfo[] = [
    { name: 'Google UK English Female', lang: 'en-GB', localService: false },
    { name: 'Google US English', lang: 'en-US', localService: false },
  ];
  class MockUtterance {
    text: string;
    lang = '';
    rate = 1;
    volume = 1;
    pitch = 1;
    voice: any = null;
    onstart: (() => void) | null = null;
    onend: (() => void) | null = null;
    onerror: ((e: { error: string }) => void) | null = null;
    constructor(text: string) {
      this.text = text;
    }
  }
  const spokenLangs: string[] = [];
  (globalThis as any).window = {
    speechSynthesis: {
      speaking: false,
      pending: false,
      paused: false,
      getVoices: () => voices,
      addEventListener: () => {},
      removeEventListener: () => {},
      resume: () => {},
      cancel: () => {},
      speak: (u: MockUtterance) => {
        spokenLangs.push(u.lang);
        u.onstart?.();
        u.onend?.();
      },
    },
  };
  (globalThis as any).SpeechSynthesisUtterance = MockUtterance;

  try {
    const gb = await playPronunciation('agenda', 'en-GB');
    const us = await playPronunciation('agenda', 'en-US');
    assert.equal(gb.ok, true);
    assert.equal(us.ok, true);
    assert.deepEqual(spokenLangs, ['en-GB', 'en-US']);
    stopSpeech();
  } finally {
    delete (globalThis as any).window;
    delete (globalThis as any).SpeechSynthesisUtterance;
  }
}

// Scenario 8: Test on small Android screens and desktop layouts
function testScenario8_MobileAndDesktopLayoutContracts() {
  const root = process.cwd();
  const modalLesson = buildTestLesson();
  const modalHtml = renderToStaticMarkup(
    React.createElement(WordDetailModal, {
      occurrences: [
        { word: modalLesson.words[0], lesson: modalLesson },
        { word: modalLesson.words[1], lesson: { ...modalLesson, id: 'lesson_2', lessonCode: '1.2' } },
      ],
      onClose: () => {},
      onToggleFavorite: () => {},
      onOpenLesson: () => {},
      onCopy: () => {},
    })
  );

  // Mobile 44px touch targets exist on modal buttons and occurrence switcher
  assert.match(modalHtml, /min-h-\[44px\]/);
  assert.match(modalHtml, /w-11 h-11/);

  // Compact mobile padding on VocabularyCard
  const cardHtml = renderToStaticMarkup(
    React.createElement(VocabularyCard, {
      word: modalLesson.words[0],
      wordNumber: 1,
      totalWords: 10,
      onToggleFavorite: () => {},
      onCopy: () => {},
    })
  );
  assert.match(cardHtml, /grid-cols-2 sm:inline-flex/);
  assert.match(cardHtml, /p-4 sm:p-8/);

  // Mobile nav bar & learner view 44px targets remain intact
  const readingSrc = fs.readFileSync(path.join(root, 'src/pages/ReadingModeView.tsx'), 'utf8');
  const librarySrc = fs.readFileSync(path.join(root, 'src/pages/VocabularyLibraryView.tsx'), 'utf8');
  const revisionSrc = fs.readFileSync(path.join(root, 'src/pages/DailyRevisionView.tsx'), 'utf8');
  assert.match(readingSrc, /min-h-\[44px\]/);
  assert.match(librarySrc, /min-h-\[44px\]/);
  assert.match(revisionSrc, /min-h-\[44px\]/);
}

// Scenario 9: Verify existing users' progress remains unchanged
function testScenario9_LegacyExistingUserDataPreserved() {
  withMockStorage(() => {
    const userId = 'legacy-existing-user';
    const lesson = buildTestLesson();

    // Legacy cloud payload stored prior to new fields (completedUpdatedAt / currentWordIndex / viewedWordIds omitted)
    const legacyCloudPayload: Partial<PersonalProgressStore> = {
      seededFromLegacy: true,
      lessonProgressByKey: {
        [lesson.id]: {
          completed: true,
          completedAt: '2026-08-14T15:20:00.000Z',
          storyCompleted: true,
          storyCompletedAt: '2026-08-14T15:35:00.000Z',
          lastStudiedAt: '2026-08-14T15:35:00.000Z',
        },
        'code:1.1': {
          completed: true,
          completedAt: '2026-08-14T15:20:00.000Z',
          storyCompleted: true,
          storyCompletedAt: '2026-08-14T15:35:00.000Z',
        },
      },
      wordProgressByKey: {
        sync_word_1: {
          isFavorite: true,
          revisionStatus: 'known',
          reviewCount: 4,
          correctCount: 4,
          incorrectCount: 0,
          difficultCount: 0,
          easeIntervalDays: 7,
          lastReviewedAt: '2026-08-14T15:25:00.000Z',
        },
      },
      activity: {
        activeDates: ['2026-08-14'],
        dailyActivityCounts: { '2026-08-14': 5 },
        quizHistory: [
          {
            id: 'quiz_legacy_1',
            date: '2026-08-14T15:30:00.000Z',
            quizType: 'mixed',
            scopeLabel: 'Lesson 1.1',
            questionCount: 10,
            score: 9,
            accuracy: 90,
            incorrectWordIds: ['sync_word_10'],
          },
        ],
        revisionHistory: [],
        readingHistory: [],
        dailyRevisionTarget: 20,
      },
      updatedAt: '2026-08-14T15:35:00.000Z',
    };

    // Merging with an un-updated fresh browser store preserves all legacy progress
    const merged = mergePersonalProgress(legacyCloudPayload, createDefaultPersonalProgress());
    const [hydrated] = applyPersonalProgressToLessons([lesson], merged);

    assert.equal(hydrated.completed, true);
    assert.equal(hydrated.completedAt, '2026-08-14T15:20:00.000Z');
    assert.equal(hydrated.storyCompleted, true);
    assert.equal(hydrated.words[0].isFavorite, true);
    assert.equal(hydrated.words[0].revisionStatus, 'known');
    assert.equal(hydrated.words[0].reviewCount, 4);
    assert.equal(merged.activity.quizHistory.length, 1);
    assert.equal(merged.activity.dailyRevisionTarget, 20);

    // Even if user browses a word in Lesson 1.1 without pressing Mark Incomplete, completed stays true
    const bareVisitLocal = createDefaultPersonalProgress();
    bareVisitLocal.lessonProgressByKey[lesson.id] = {
      completed: false,
      currentWordIndex: 1,
      currentWordUpdatedAt: '2026-12-12T10:00:00.000Z',
    };
    const mergedWithVisit = mergePersonalProgress(legacyCloudPayload, bareVisitLocal);
    assert.equal(mergedWithVisit.lessonProgressByKey[lesson.id]?.completed, true);
    assert.equal(mergedWithVisit.lessonProgressByKey[lesson.id]?.currentWordIndex, 1);
    void userId;
  });
}

async function main() {
  testScenario1_CompleteLessonAndReload();
  testScenario2_CloseBrowserKeepaliveAndReopen();
  testScenario3_LogoutAndReLogin();
  testScenario4_MultiDeviceConflictResolution();
  testScenario5_NextPreviousCardScrollAndCompletion();
  testScenario6_NetworkInterruptionSafety();
  await testScenario7_PronunciationControlsAndPlayback();
  testScenario8_MobileAndDesktopLayoutContracts();
  testScenario9_LegacyExistingUserDataPreserved();
  console.log('ALL 9 PROGRESS SYNC & MOBILE REGRESSION SCENARIOS PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
