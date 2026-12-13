import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  findStrictAccentVoice,
  formatUnavailableAccentMessage,
  MinimalVoiceInfo,
  playPronunciation,
  stopSpeech,
} from './speech';
import { Lesson } from '../types/vocab';
import { LessonDetailView } from '../pages/LessonDetailView';
import { ReadingModeView } from '../pages/ReadingModeView';

function testStrictAccentSelection() {
  const mixedVoices: MinimalVoiceInfo[] = [
    { name: 'Google US English', lang: 'en-US', localService: false },
    { name: 'Google UK English Female', lang: 'en-GB', localService: false },
    { name: 'Samantha', lang: 'en_US', localService: true },
    { name: 'Daniel', lang: 'en-GB', localService: true },
    { name: 'Karen', lang: 'en-AU', localService: true },
  ];

  const uk = findStrictAccentVoice('en-GB', mixedVoices);
  assert.ok(uk, 'Expected an en-GB voice to be selected');
  assert.equal(uk.lang.toLowerCase(), 'en-gb');

  const us = findStrictAccentVoice('en-US', mixedVoices);
  assert.ok(us, 'Expected an en-US voice to be selected');
  assert.equal(us.lang.replace('_', '-').toLowerCase(), 'en-us');

  // Strictness: if only en-US exists, British MUST return undefined (never play en-US silently)
  const usOnly: MinimalVoiceInfo[] = [
    { name: 'Samantha', lang: 'en-US', localService: true },
    { name: 'Alex', lang: 'en-US', localService: true },
  ];
  assert.equal(findStrictAccentVoice('en-GB', usOnly), undefined);
  const ukUnavailableMsg = formatUnavailableAccentMessage('en-GB', usOnly);
  assert.match(ukUnavailableMsg, /British English \(en-GB\)/);
  assert.match(ukUnavailableMsg, /unavailable/i);

  // Strictness: if only en-GB exists, American MUST return undefined (never play en-GB silently)
  const gbOnly: MinimalVoiceInfo[] = [
    { name: 'Daniel', lang: 'en-GB', localService: true },
    { name: 'Google UK English Male', lang: 'en-GB', localService: false },
  ];
  assert.equal(findStrictAccentVoice('en-US', gbOnly), undefined);
  const usUnavailableMsg = formatUnavailableAccentMessage('en-US', gbOnly);
  assert.match(usUnavailableMsg, /American English \(en-US\)/);
  assert.match(usUnavailableMsg, /unavailable/i);

  // Empty voice list check
  assert.equal(findStrictAccentVoice('en-GB', []), undefined);
  assert.match(formatUnavailableAccentMessage('en-GB', []), /no browser speech voices/i);
}

async function testPlaybackCancellationAndUnavailableHandling() {
  const spoken: Array<{ text: string; lang: string; voiceName: string }> = [];
  let cancelCount = 0;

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

  let currentVoices: MinimalVoiceInfo[] = [
    { name: 'Google UK English Female', lang: 'en-GB', localService: false },
    { name: 'Daniel', lang: 'en-GB', localService: true },
    { name: 'Google US English', lang: 'en-US', localService: false },
    { name: 'Samantha', lang: 'en-US', localService: true },
  ];

  let nextErrorCode: string | null = null;

  const mockSpeechSynthesis = {
    speaking: false,
    pending: false,
    paused: false,
    getVoices: () => currentVoices,
    addEventListener: () => {},
    removeEventListener: () => {},
    resume: () => {},
    cancel: () => {
      cancelCount += 1;
      mockSpeechSynthesis.speaking = false;
      mockSpeechSynthesis.pending = false;
    },
    speak: (utterance: MockUtterance) => {
      spoken.push({
        text: utterance.text,
        lang: utterance.lang,
        voiceName: utterance.voice?.name || '',
      });
      if (nextErrorCode) {
        const err = nextErrorCode;
        nextErrorCode = null;
        utterance.onerror?.({ error: err });
        return;
      }
      mockSpeechSynthesis.speaking = true;
      utterance.onstart?.();
      mockSpeechSynthesis.speaking = false;
      utterance.onend?.();
    },
  };

  (globalThis as any).window = { speechSynthesis: mockSpeechSynthesis };
  (globalThis as any).SpeechSynthesisUtterance = MockUtterance;

  try {
    // 1. Idle speak should NOT call cancel() needlessly before speaking
    const cancelBeforeIdleSpeak = cancelCount;
    let startCalled = 0;
    let endCalled = 0;
    const ukRes = await playPronunciation('agenda', 'en-GB', {
      onStart: () => {
        startCalled += 1;
      },
      onEnd: () => {
        endCalled += 1;
      },
    });
    assert.equal(cancelCount, cancelBeforeIdleSpeak, 'Idle speak must not call cancel()');
    assert.equal(ukRes.ok, true);
    if (ukRes.ok) {
      assert.equal(ukRes.accent, 'en-GB');
      assert.equal(ukRes.voiceLang, 'en-GB');
      assert.equal(ukRes.voiceName, 'Daniel');
    }
    assert.equal(startCalled, 1);
    assert.equal(endCalled, 1);

    // 2. When speaking is active, switching to American MUST cancel prior audio before speaking
    mockSpeechSynthesis.speaking = true;
    const beforeCancel = cancelCount;
    const usRes = await playPronunciation('agenda', 'en-US');
    assert.ok(cancelCount > beforeCancel, 'Expected active speech to be cancelled before playing new accent');
    assert.equal(usRes.ok, true);
    if (usRes.ok) {
      assert.equal(usRes.accent, 'en-US');
      assert.equal(usRes.voiceLang, 'en-US');
      assert.equal(usRes.voiceName, 'Samantha');
    }

    // 3. If first en-GB voice fails with synthesis-failed, retries next en-GB voice (never en-US)
    nextErrorCode = 'synthesis-failed';
    const retryUkRes = await playPronunciation('schedule', 'en-GB');
    assert.equal(retryUkRes.ok, true);
    if (retryUkRes.ok) {
      assert.equal(retryUkRes.voiceLang, 'en-GB');
      assert.equal(retryUkRes.voiceName, 'Google UK English Female');
    }

    // 4. Autoplay not-allowed error surfaces clear user-friendly message and returns ok: false
    nextErrorCode = 'not-allowed';
    let blockedMsg = '';
    const blockedRes = await playPronunciation('schedule', 'en-US', {
      onUnavailable: (msg) => {
        blockedMsg = msg;
      },
    });
    assert.equal(blockedRes.ok, false);
    assert.match(blockedMsg, /autoplay restriction/i);

    // 5. When requested accent is missing, MUST NOT speak wrong accent
    currentVoices = [{ name: 'Google US English', lang: 'en-US' }];
    const spokenCountBeforeUnavailable = spoken.length;
    let unavailableMsg = '';
    const missingUk = await playPronunciation('agenda', 'en-GB', {
      onUnavailable: (msg) => {
        unavailableMsg = msg;
      },
    });
    assert.equal(missingUk.ok, false);
    if (!missingUk.ok) {
      assert.equal(missingUk.reason, 'voice-unavailable');
    }
    assert.equal(spoken.length, spokenCountBeforeUnavailable, 'Should never speak wrong accent');
    assert.match(unavailableMsg, /British English \(en-GB\)/);

    stopSpeech();
  } finally {
    delete (globalThis as any).window;
    delete (globalThis as any).SpeechSynthesisUtterance;
  }
}

function buildTenWordLesson(): Lesson {
  const words = [
    'aged',
    'agency',
    'agenda',
    'agent',
    'aggressive',
    'ago',
    'agree',
    'agreement',
    'ah',
    'ahead',
  ].map((w, idx) => ({
    id: `word_${idx + 1}`,
    sourceNumber: idx + 1,
    word: w,
    partOfSpeech: 'noun',
    cefrLevel: 'B1',
    banglaMeaning: `বাংলা অর্থ ${idx + 1}`,
    exampleSentence: `Sample sentence using ${w} cleanly.`,
    banglaTranslation: `বাংলা অনুবাদ ${idx + 1}`,
    synonyms: [{ term: `syn-${w}`, meaning: `প্রতিশব্দ ${idx + 1}` }],
    antonyms: [{ term: `ant-${w}`, meaning: `বিপরীত শব্দ ${idx + 1}` }],
    isFavorite: idx === 0,
    revisionStatus: 'new' as const,
    reviewCount: 0,
    correctCount: 0,
    incorrectCount: 0,
    difficultCount: 0,
  }));

  return {
    id: 'lesson_1_1',
    partNumber: 1,
    lessonIndexInPart: 1,
    lessonCode: '1.1',
    wordRangeStart: 1,
    wordRangeEnd: 10,
    words,
    story: 'An aged diplomat visited the travel agency ahead of the morning meeting to review the agenda.',
    banglaSummary: 'একজন বয়স্ক কূটনীতিক সভার আগে এজেন্সিতে গিয়েছিলেন।',
    storyWordReview: [
      {
        id: 'rev_1',
        word: 'aged',
        meaning: 'বয়স্ক',
        phrase: 'aged diplomat',
        usage: 'describes someone who is elderly',
      },
    ],
    storyWordReviewRaw: '',
    completed: false,
    storyCompleted: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function testSingleWordRenderingAndReadingModeSeparation() {
  const lesson = buildTenWordLesson();

  const lessonHtml = renderToStaticMarkup(
    React.createElement(LessonDetailView, {
      lesson,
      prevLesson: null,
      nextLesson: null,
      canManageContent: false,
      onBack: () => {},
      onOpenLesson: () => {},
      onOpenReadingMode: () => {},
      onEditLesson: () => {},
      onDeleteLesson: () => {},
      onToggleComplete: () => {},
      onToggleFavoriteWord: () => {},
      onStartLessonRevision: () => {},
      onCopy: () => {},
    })
  );

  // 1. Only the first vocabulary word is rendered on initial load
  assert.match(lessonHtml, /Word 1 of 10/);
  assert.match(lessonHtml, />aged</);
  assert.match(lessonHtml, /Sample sentence using aged cleanly\./);
  assert.match(lessonHtml, /বাংলা অর্থ 1/);
  assert.match(lessonHtml, /বাংলা অনুবাদ 1/);
  assert.match(lessonHtml, /syn-aged/);
  assert.match(lessonHtml, /ant-aged/);

  // 2. Remaining 9 words must NOT be rendered in the study view
  for (const hiddenWord of ['agency', 'agenda', 'agent', 'aggressive', 'agreement', 'ahead']) {
    assert.equal(
      lessonHtml.includes(`>${hiddenWord}<`),
      false,
      `Expected ${hiddenWord} NOT to be rendered alongside Word 1`
    );
  }

  // 3. Compact pronunciation buttons, scroll target offset, and navigation controls exist; redundant Audio Check is removed
  assert.match(lessonHtml, /British Pronunciation/);
  assert.match(lessonHtml, /American Pronunciation/);
  assert.match(lessonHtml, /🇬🇧 British/);
  assert.match(lessonHtml, /🇺🇸 American/);
  assert.match(lessonHtml, /scroll-mt-16/);
  assert.equal(lessonHtml.includes('Audio Check'), false);
  assert.equal(lessonHtml.includes('Test British'), false);
  assert.equal(lessonHtml.includes('Test American'), false);
  assert.match(lessonHtml, /Previous/);
  assert.match(lessonHtml, /Next/);
  assert.match(lessonHtml, /Reading Mode/);

  // 4. Story, Bangla Summary, and Story Word Review are NOT inside LessonDetailView
  assert.equal(lessonHtml.includes('একজন বয়স্ক কূটনীতিক সভার আগে এজেন্সিতে গিয়েছিলেন'), false);
  assert.equal(lessonHtml.includes('Story Word Review'), false);
  assert.equal(lessonHtml.includes('বাংলা সারাংশ'), false);

  // 5. Restores saved currentWordIndex directly on lesson open (e.g., resuming on Word 4)
  const resumedLesson: Lesson = {
    ...lesson,
    currentWordIndex: 3,
    viewedWordIds: ['word_1', 'word_2', 'word_3', 'word_4'],
  };
  const resumedHtml = renderToStaticMarkup(
    React.createElement(LessonDetailView, {
      lesson: resumedLesson,
      prevLesson: null,
      nextLesson: null,
      canManageContent: false,
      onBack: () => {},
      onOpenLesson: () => {},
      onOpenReadingMode: () => {},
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
  assert.match(resumedHtml, /Word 4 of 10/);
  assert.match(resumedHtml, />agent</);
  assert.equal(resumedHtml.includes('>aged<'), false);

  // 6. ReadingModeView renders Story, Bangla Summary, and Story Word Review
  const readingHtml = renderToStaticMarkup(
    React.createElement(ReadingModeView, {
      lessons: [lesson],
      initialLessonId: lesson.id,
      focusMode: false,
      onToggleFocusMode: () => {},
      onMarkStoryCompleted: () => {},
      onNavigateAddLesson: () => {},
      onOpenVocabulary: () => {},
    })
  );

  assert.match(readingHtml, /Story Reading/);
  assert.match(readingHtml, /একজন বয়স্ক কূটনীতিক সভার আগে এজেন্সিতে গিয়েছিলেন/);
  assert.match(readingHtml, /বাংলা সারাংশ/);
  assert.match(readingHtml, /Story Word Review/);
  assert.match(readingHtml, /Vocabulary Cards/);
}

async function main() {
  testStrictAccentSelection();
  await testPlaybackCancellationAndUnavailableHandling();
  testSingleWordRenderingAndReadingModeSeparation();
  console.log('ALL LEARNER STUDY & PRONUNCIATION REGRESSION TESTS PASSED');
}

void main();
