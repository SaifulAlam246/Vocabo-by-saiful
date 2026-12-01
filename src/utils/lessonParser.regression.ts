import assert from 'node:assert/strict';
import { PASTE_TEMPLATE_EXAMPLE, SAMPLE_LESSON_1_1 } from '../data/sampleLesson.ts';
import type { VocabWord } from '../types/vocab.ts';
import {
  formatLessonToMarkdown,
  formatVocabWordsToMarkdown,
  parseLessonContent,
} from './lessonParser.ts';

function buildSampleAiWords(): VocabWord[] {
  const raw = [
    ['Resilient', 'adjective', 'B2'],
    ['Pragmatic', 'adjective', 'C1'],
    ['Meticulous', 'adjective', 'C1'],
    ['Collaborate', 'verb', 'B2'],
    ['Inevitable', 'adjective', 'B2'],
    ['Substantial', 'adjective', 'B2'],
    ['Articulate', 'adjective', 'C1'],
    ['Feasible', 'adjective', 'B2'],
    ['Ambiguous', 'adjective', 'C1'],
    ['Sustain', 'verb', 'B2'],
  ] as const;

  return raw.map(([word, partOfSpeech, cefrLevel], idx) => ({
    id: `ai_reg_${idx + 1}`,
    sourceNumber: 21 + idx,
    wordOrder: idx + 1,
    word,
    partOfSpeech,
    cefrLevel,
    banglaMeaning: `${word} শব্দের সহজ বাংলা অর্থ`,
    exampleSentence: `Using the word ${word.toLowerCase()} clearly improves workplace communication.`,
    banglaTranslation: `${word} শব্দটির সঠিক ব্যবহার কর্মক্ষেত্রে যোগাযোগ উন্নত করে।`,
    synonyms: [
      { term: `SynA${idx + 1}`, meaning: `সমার্থক ১` },
      { term: `SynB${idx + 1}`, meaning: `সমার্থক ২` },
      { term: `SynC${idx + 1}`, meaning: `সমার্থক ৩` },
    ],
    antonyms: [
      { term: `AntA${idx + 1}`, meaning: `বিপরীত ১` },
      { term: `AntB${idx + 1}`, meaning: `বিপরীত ২` },
    ],
    isFavorite: false,
    revisionStatus: 'new',
    reviewCount: 0,
    correctCount: 0,
    incorrectCount: 0,
    difficultCount: 0,
  }));
}

export function runLessonParserRegressionTests(): void {
  const aiWords = buildSampleAiWords();
  const generatedStory =
    'Tariq stayed **resilient** and **pragmatic** during the **inevitable** project delays. With **meticulous** planning, his team could **collaborate** and **sustain** **substantial** progress toward a **feasible** launch while clarifying **ambiguous** goals with **articulate** updates.';
  const generatedBanglaSummary =
    'তারিক অনিবার্য বিলম্বের মধ্যেও দৃঢ় ও বাস্তববাদী ছিলেন। নিখুঁত পরিকল্পনার মাধ্যমে তার দল একসাথে কাজ করে টেকসই ও উল্লেখযোগ্য অগ্রগতি অর্জন করে।';
  const generatedReviewRaw = aiWords
    .map((w, idx) => `${idx + 1}. **${w.word}** (${w.banglaMeaning}): Used naturally in the team story.`)
    .join('\n');

  // 1. Exact output produced by AdminAiVocabGenerator "Copy Lesson Markdown" (formatLessonToMarkdown on preview lesson)
  const previewLessonFromAiGenerator = {
    id: 'ai_preview_lesson',
    partNumber: 2,
    lessonIndexInPart: 1,
    lessonCode: '2.1',
    wordRangeStart: 21,
    wordRangeEnd: 30,
    words: aiWords,
    story: generatedStory,
    banglaSummary: generatedBanglaSummary,
    storyWordReview: [],
    storyWordReviewRaw: generatedReviewRaw,
    completed: false,
    createdAt: '2026-11-27T00:00:00.000Z',
    updatedAt: '2026-11-27T00:00:00.000Z',
  };
  const exactCopiedMarkdown = formatLessonToMarkdown(previewLessonFromAiGenerator);
  const fullAiResult = parseLessonContent(exactCopiedMarkdown);

  assert.equal(fullAiResult.detectedWordCount, 10, 'Copy Lesson Markdown must detect all 10 words');
  assert.deepEqual(
    fullAiResult.draft.words.map((w) => w.word),
    aiWords.map((w) => w.word)
  );
  aiWords.forEach((expected, idx) => {
    const actual = fullAiResult.draft.words[idx];
    assert.equal(actual.sourceNumber, 21 + idx);
    assert.equal(actual.partOfSpeech, expected.partOfSpeech);
    assert.equal(actual.cefrLevel, expected.cefrLevel);
    assert.equal(actual.banglaMeaning, expected.banglaMeaning);
    assert.equal(actual.exampleSentence, expected.exampleSentence);
    assert.equal(actual.banglaTranslation, expected.banglaTranslation);
    assert.equal(actual.synonyms.length, 3);
    assert.equal(actual.antonyms.length, 2);
  });
  assert.equal(fullAiResult.hasStory, true, 'Copy Lesson Markdown must detect Story');
  assert.equal(fullAiResult.draft.story, generatedStory);
  assert.equal(fullAiResult.hasBanglaSummary, true, 'Copy Lesson Markdown must detect Bangla Summary');
  assert.equal(fullAiResult.draft.banglaSummary, generatedBanglaSummary);
  assert.equal(
    fullAiResult.hasStoryWordReview,
    true,
    'Copy Lesson Markdown must detect Story Word Review'
  );
  assert.equal(fullAiResult.draft.storyWordReview.length, 10);
  assert.equal(
    fullAiResult.warnings.length,
    0,
    `Full AI Copy Lesson Markdown expected 0 warnings, got: ${fullAiResult.warnings.join(' | ')}`
  );

  // 2. Words-only Markdown format (backward compatibility when user pastes only words)
  const copiedWordsOnlyMarkdown = formatVocabWordsToMarkdown(aiWords, 21);
  const wordsOnlyResult = parseLessonContent(copiedWordsOnlyMarkdown);
  assert.equal(wordsOnlyResult.detectedWordCount, 10, 'Words-only Markdown must detect 10 words');
  assert.deepEqual(
    wordsOnlyResult.draft.words.map((w) => w.word),
    aiWords.map((w) => w.word)
  );

  // 3. Colon-less UI / label-above-value copy matching AdminAiVocabGenerator card labels + Story/Summary/Review
  const colonlessUiCopy = [
    ...aiWords.map((w, idx) =>
      [
        `Word #${idx + 1}`,
        'Word',
        w.word,
        'Part of Speech',
        w.partOfSpeech ?? 'noun',
        'CEFR Level',
        w.cefrLevel ?? 'B2',
        'Meaning in simple Bangla',
        w.banglaMeaning,
        'Natural English Example',
        w.exampleSentence,
        'Natural Bangla Translation',
        w.banglaTranslation,
        'Synonyms with Bangla meanings (3–5)',
        w.synonyms.map((s) => `${s.term} (${s.meaning})`).join(', '),
        'Antonyms with Bangla meanings (2–4)',
        w.antonyms.map((a) => `${a.term} (${a.meaning})`).join(', '),
      ].join('\n')
    ),
    '## Story',
    'A complete story using all 10 words.',
    '## বাংলা সারাংশ',
    '১০টি শব্দ নিয়ে লেখা গল্পের বাংলা সারাংশ।',
    '## Story Word Review',
    '- **Resilient** (দৃঢ়): stayed strong under pressure.',
  ].join('\n\n');

  const uiCopyResult = parseLessonContent(colonlessUiCopy);
  assert.equal(uiCopyResult.detectedWordCount, 10, 'Colon-less UI copy must detect 10 words');
  assert.deepEqual(
    uiCopyResult.draft.words.map((w) => w.word),
    aiWords.map((w) => w.word)
  );
  assert.equal(uiCopyResult.hasStory, true);
  assert.equal(uiCopyResult.hasBanglaSummary, true);
  assert.equal(uiCopyResult.hasStoryWordReview, true);
  assert.equal(
    uiCopyResult.warnings.length,
    0,
    `Colon-less UI copy expected 0 warnings, got: ${uiCopyResult.warnings.join(' | ')}`
  );

  // 4. Exact JSON output returned by /api/admin/generate-vocab
  const apiJsonPayload = JSON.stringify({
    model: 'gemini-4-hydrogen',
    entries: aiWords.map((w) => ({
      word: w.word,
      partOfSpeech: w.partOfSpeech,
      cefrLevel: w.cefrLevel,
      banglaMeaning: w.banglaMeaning,
      exampleSentence: w.exampleSentence,
      banglaTranslation: w.banglaTranslation,
      synonyms: w.synonyms,
      antonyms: w.antonyms,
    })),
    story: generatedStory,
    banglaSummary: generatedBanglaSummary,
    storyWordReview: aiWords.map((w) => ({
      word: w.word,
      meaning: w.banglaMeaning,
      usage: 'Used naturally in the team story.',
    })),
  });
  const jsonResult = parseLessonContent(apiJsonPayload);
  assert.equal(jsonResult.detectedWordCount, 10, 'API JSON payload must detect 10 words');
  assert.deepEqual(
    jsonResult.draft.words.map((w) => w.word),
    aiWords.map((w) => w.word)
  );
  assert.equal(jsonResult.hasStory, true, 'API JSON payload must detect Story');
  assert.equal(jsonResult.hasBanglaSummary, true, 'API JSON payload must detect Bangla Summary');
  assert.equal(
    jsonResult.hasStoryWordReview,
    true,
    'API JSON payload must detect Story Word Review'
  );
  assert.equal(jsonResult.draft.storyWordReview.length, 10);
  assert.equal(
    jsonResult.warnings.length,
    0,
    `API JSON payload expected 0 warnings, got: ${jsonResult.warnings.join(' | ')}`
  );

  // 5. Unnumbered, keycap-emoji, blockquote, and mixed headings + section heading variants
  const mixedHeadingsDoc = [
    '# Lesson 3',
    '## Vocabulary List',
    '## Abandon\n**Meaning:** ত্যাগ করা\n**Example:** Do not abandon hope.\n**বাংলা:** আশা ত্যাগ করো না।',
    '### Ability (noun) [A2]\n**Meaning:** দক্ষতা\n**Example:** She has great ability.\n**বাংলা:** তার দারুণ দক্ষতা আছে।',
    '> ## 3️⃣ Abroad (adv., B1)\n**Meaning:** বিদেশে\n**Example:** He studies abroad.\n**বাংলা:** সে বিদেশে পড়ে।',
    '### **Absolute** — adjective [B2]\n**Meaning:** সম্পূর্ণ\n**Example:** Absolute silence.\n**বাংলা:** সম্পূর্ণ নীরবতা।',
    '## Absorb\n**Meaning:** শোষণ করা\n**Example:** Plants absorb water.\n**বাংলা:** উদ্ভিদ পানি শোষণ করে।',
    '### Abstract\n**Meaning:** বিমূর্ত\n**Example:** An abstract idea.\n**বাংলা:** একটি বিমূর্ত ধারণা।',
    '## Academic\n**Meaning:** শিক্ষাগত\n**Example:** Academic success.\n**বাংলা:** শিক্ষাগত সাফল্য।',
    '### Accept\n**Meaning:** গ্রহণ করা\n**Example:** Accept the offer.\n**বাংলা:** প্রস্তাবটি গ্রহণ করো।',
    '## Access\n**Meaning:** প্রবেশাধিকার\n**Example:** Free access.\n**বাংলা:** বিনামূল্যে প্রবেশাধিকার।',
    '### Accomplish\n**Meaning:** অর্জন করা\n**Example:** Accomplish your goal.\n**বাংলা:** তোমার লক্ষ্য অর্জন করো।',
    '## Practice Story',
    'A concise story using these ten words.',
    '## Bangla Story Summary',
    'এই গল্পের সংক্ষিপ্ত বাংলা সারাংশ।',
    '## Story Word Review',
    '- **Abandon** (ত্যাগ করা): used in sentence one.',
  ].join('\n\n');

  const mixedResult = parseLessonContent(mixedHeadingsDoc);
  assert.equal(mixedResult.detectedWordCount, 10, 'Mixed headings doc must detect 10 words');
  assert.equal(mixedResult.hasStory, true, 'Practice Story heading must be detected');
  assert.equal(mixedResult.hasBanglaSummary, true, 'Bangla Story Summary must be detected');
  assert.equal(mixedResult.hasStoryWordReview, true, 'Story Word Review must be detected');
  assert.equal(mixedResult.warnings.length, 0);

  // 6. Legacy ChatGPT template & existing lesson backup roundtrip preservation
  const legacyResult = parseLessonContent(PASTE_TEMPLATE_EXAMPLE);
  assert.equal(legacyResult.detectedWordCount, 10);
  assert.equal(legacyResult.hasStory, true);
  assert.equal(legacyResult.hasBanglaSummary, true);
  assert.equal(legacyResult.hasStoryWordReview, true);
  assert.equal(legacyResult.draft.storyWordReview.length, 10);
  assert.equal(legacyResult.warnings.length, 0);

  const backupMd = formatLessonToMarkdown(SAMPLE_LESSON_1_1);
  const backupRoundtrip = parseLessonContent(backupMd);
  assert.equal(backupRoundtrip.detectedWordCount, 10);
  assert.equal(backupRoundtrip.hasStory, true);
  assert.equal(backupRoundtrip.hasBanglaSummary, true);
  assert.equal(backupRoundtrip.draft.storyWordReview.length, 10);
  assert.equal(backupRoundtrip.warnings.length, 0);
}

runLessonParserRegressionTests();
console.log('REGRESSION_PASSED: All 6 lessonParser & AI Vocabulary Generator test suites passed.');
