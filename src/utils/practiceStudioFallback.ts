import { Lesson, VocabWord } from '../types/vocab';
import {
  SentenceStructure,
  SentenceStructureCategory,
} from '../types/sentenceStructures';
import {
  PracticeCategory,
  PracticeDifficulty,
  PracticeQuestion,
  PracticeQuestionAttempt,
  StructureExerciseType,
  VocabExerciseType,
} from '../types/practiceStudio';

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function maskTargetWord(sentence: string, targetWord: string): string | null {
  if (!sentence.trim() || !targetWord.trim()) return null;
  const escaped = targetWord.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rx = new RegExp(`\\b${escaped}(?:s|es|ed|d|ing|ly)?\\b`, 'i');
  if (!rx.test(sentence)) return null;
  return sentence.replace(rx, '______');
}

function buildVocabQuestionForEntry(
  entry: { word: VocabWord; lesson: Lesson },
  allWords: Array<{ word: VocabWord; lesson: Lesson }>,
  preferredType: VocabExerciseType,
  difficulty: PracticeDifficulty,
  idx: number
): PracticeQuestion | null {
  const { word, lesson } = entry;
  const sourceMeta = `Lesson ${lesson.lessonCode}${word.partOfSpeech ? ` · ${word.partOfSpeech}` : ''}${word.cefrLevel ? ` · ${word.cefrLevel}` : ''}`;

  const allMeanings = Array.from(
    new Set(allWords.map((p) => p.word.banglaMeaning.trim()).filter(Boolean))
  );
  const allWordTerms = Array.from(
    new Set(allWords.map((p) => p.word.word.trim()).filter(Boolean))
  );
  const allSyns = Array.from(
    new Set(allWords.flatMap((p) => p.word.synonyms.map((s) => s.term.trim())).filter(Boolean))
  );
  const allAnts = Array.from(
    new Set(allWords.flatMap((p) => p.word.antonyms.map((a) => a.term.trim())).filter(Boolean))
  );

  if (preferredType === 'vocab-en-to-bn' && word.banglaMeaning) {
    const distractors = shuffleArray(
      allMeanings.filter((m) => m !== word.banglaMeaning.trim())
    ).slice(0, 3);
    if (distractors.length >= 1) {
      return {
        id: `ps_fb_${word.id}_${idx}`,
        domain: 'vocabulary',
        exerciseType: 'vocab-en-to-bn',
        inputMode: 'multiple-choice',
        difficulty,
        sourceId: word.id,
        sourceLabel: word.word,
        sourceMeta,
        lessonId: lesson.id,
        lessonCode: lesson.lessonCode,
        promptTitle: 'Select the matching Bangla meaning',
        promptEnglish: word.word,
        promptBangla: word.partOfSpeech ? `Part of speech: ${word.partOfSpeech}` : '',
        hintBangla: 'শব্দটির মূল অর্থ মনে করার চেষ্টা করুন।',
        options: shuffleArray([word.banglaMeaning.trim(), ...distractors]),
        expectedAnswer: word.banglaMeaning.trim(),
        acceptedAnswers: [],
        explanationBangla: `${word.word} শব্দের অর্থ "${word.banglaMeaning}"।${word.exampleSentence ? ` উদাহরণ: ${word.exampleSentence}` : ''}`,
        audioText: word.word,
      };
    }
  }

  if (preferredType === 'vocab-bn-to-en' && word.banglaMeaning) {
    return {
      id: `ps_fb_${word.id}_${idx}`,
      domain: 'vocabulary',
      exerciseType: 'vocab-bn-to-en',
      inputMode: 'text-input',
      difficulty,
      sourceId: word.id,
      sourceLabel: word.word,
      sourceMeta,
      lessonId: lesson.id,
      lessonCode: lesson.lessonCode,
      promptTitle: 'Write the English word for this Bangla meaning',
      promptEnglish: word.partOfSpeech ? `(${word.partOfSpeech})` : '',
      promptBangla: word.banglaMeaning,
      hintBangla: `শব্দটি "${word.word[0].toUpperCase()}" অক্ষর দিয়ে শুরু হয় (${word.word.length} অক্ষর)।`,
      expectedAnswer: word.word.trim(),
      acceptedAnswers: word.synonyms.slice(0, 2).map((s) => s.term.trim()).filter(Boolean),
      explanationBangla: `"${word.banglaMeaning}"-এর ইংরেজি হলো "${word.word}"।`,
    };
  }

  if (preferredType === 'vocab-fill-blank') {
    const masked = maskTargetWord(word.exampleSentence, word.word);
    if (masked) {
      const distractors = shuffleArray(
        allWordTerms.filter((w) => w.toLowerCase() !== word.word.trim().toLowerCase())
      ).slice(0, 3);
      const useChoice = difficulty === 'easy' && distractors.length >= 2;
      return {
        id: `ps_fb_${word.id}_${idx}`,
        domain: 'vocabulary',
        exerciseType: 'vocab-fill-blank',
        inputMode: useChoice ? 'multiple-choice' : 'text-input',
        difficulty,
        sourceId: word.id,
        sourceLabel: word.word,
        sourceMeta,
        lessonId: lesson.id,
        lessonCode: lesson.lessonCode,
        promptTitle: 'Fill in the blank with the correct vocabulary word',
        promptEnglish: masked,
        promptBangla: word.banglaTranslation || word.banglaMeaning,
        hintBangla: `ইঙ্গিত: "${word.banglaMeaning}"`,
        ...(useChoice ? { options: shuffleArray([word.word.trim(), ...distractors]) } : {}),
        expectedAnswer: word.word.trim(),
        acceptedAnswers: [word.exampleSentence.trim()],
        explanationBangla: `এখানে সঠিক শব্দ "${word.word}" (${word.banglaMeaning})।`,
      };
    }
  }

  if (preferredType === 'vocab-choose-word') {
    const distractors = shuffleArray(
      allWordTerms.filter((w) => w.toLowerCase() !== word.word.trim().toLowerCase())
    ).slice(0, 3);
    if (distractors.length >= 1) {
      return {
        id: `ps_fb_${word.id}_${idx}`,
        domain: 'vocabulary',
        exerciseType: 'vocab-choose-word',
        inputMode: 'multiple-choice',
        difficulty,
        sourceId: word.id,
        sourceLabel: word.word,
        sourceMeta,
        lessonId: lesson.id,
        lessonCode: lesson.lessonCode,
        promptTitle: 'Choose the correct English word',
        promptEnglish: word.banglaMeaning,
        promptBangla: word.banglaTranslation || 'উপযুক্ত ইংরেজি শব্দটি বেছে নিন।',
        hintBangla: word.partOfSpeech ? `এটি একটি ${word.partOfSpeech}` : 'অর্থ মিলিয়ে বেছে নিন।',
        options: shuffleArray([word.word.trim(), ...distractors]),
        expectedAnswer: word.word.trim(),
        acceptedAnswers: [],
        explanationBangla: `"${word.word}" মানে "${word.banglaMeaning}"।`,
      };
    }
  }

  if (preferredType === 'vocab-synonym-antonym') {
    if (word.synonyms.length > 0) {
      const targetSyn = word.synonyms[0].term.trim();
      const ownSyns = new Set(word.synonyms.map((s) => s.term.trim().toLowerCase()));
      const distractors = shuffleArray(
        Array.from(new Set([...allSyns, ...allWordTerms])).filter(
          (t) => t.toLowerCase() !== word.word.toLowerCase() && !ownSyns.has(t.toLowerCase())
        )
      ).slice(0, 3);
      if (targetSyn && distractors.length >= 2) {
        return {
          id: `ps_fb_${word.id}_${idx}`,
          domain: 'vocabulary',
          exerciseType: 'vocab-synonym-antonym',
          inputMode: difficulty === 'hard' ? 'text-input' : 'multiple-choice',
          difficulty,
          sourceId: word.id,
          sourceLabel: word.word,
          sourceMeta,
          lessonId: lesson.id,
          lessonCode: lesson.lessonCode,
          promptTitle: 'Find a synonym (সমার্থক শব্দ) for this word',
          promptEnglish: word.word,
          promptBangla: `অর্থ: ${word.banglaMeaning}`,
          hintBangla: 'একই বা কাছাকাছি অর্থের শব্দটি বেছে নিন।',
          ...(difficulty !== 'hard' ? { options: shuffleArray([targetSyn, ...distractors]) } : {}),
          expectedAnswer: targetSyn,
          acceptedAnswers: word.synonyms.map((s) => s.term.trim()).filter(Boolean),
          explanationBangla: `"${word.word}"-এর সমার্থক শব্দ হলো "${targetSyn}"।`,
          audioText: word.word,
        };
      }
    }
    if (word.antonyms.length > 0) {
      const targetAnt = word.antonyms[0].term.trim();
      const ownAnts = new Set(word.antonyms.map((a) => a.term.trim().toLowerCase()));
      const distractors = shuffleArray(
        Array.from(new Set([...allAnts, ...allWordTerms])).filter(
          (t) => t.toLowerCase() !== word.word.toLowerCase() && !ownAnts.has(t.toLowerCase())
        )
      ).slice(0, 3);
      if (targetAnt && distractors.length >= 2) {
        return {
          id: `ps_fb_${word.id}_${idx}`,
          domain: 'vocabulary',
          exerciseType: 'vocab-synonym-antonym',
          inputMode: difficulty === 'hard' ? 'text-input' : 'multiple-choice',
          difficulty,
          sourceId: word.id,
          sourceLabel: word.word,
          sourceMeta,
          lessonId: lesson.id,
          lessonCode: lesson.lessonCode,
          promptTitle: 'Find an antonym (বিপরীত শব্দ) for this word',
          promptEnglish: word.word,
          promptBangla: `অর্থ: ${word.banglaMeaning}`,
          hintBangla: 'বিপরীত অর্থের শব্দটি বেছে নিন।',
          ...(difficulty !== 'hard' ? { options: shuffleArray([targetAnt, ...distractors]) } : {}),
          expectedAnswer: targetAnt,
          acceptedAnswers: word.antonyms.map((a) => a.term.trim()).filter(Boolean),
          explanationBangla: `"${word.word}"-এর বিপরীত শব্দ হলো "${targetAnt}"।`,
          audioText: word.word,
        };
      }
    }
  }

  if (preferredType === 'vocab-complete-sentence') {
    const words = word.exampleSentence.split(/\s+/);
    const stem =
      words.length >= 5
        ? `${words.slice(0, Math.ceil(words.length / 2)).join(' ')} ______.`
        : `We should use "${word.word}" when ______.`;
    return {
      id: `ps_fb_${word.id}_${idx}`,
      domain: 'vocabulary',
      exerciseType: 'vocab-complete-sentence',
      inputMode: 'text-input',
      difficulty,
      sourceId: word.id,
      sourceLabel: word.word,
      sourceMeta,
      lessonId: lesson.id,
      lessonCode: lesson.lessonCode,
      promptTitle: `Complete the sentence naturally using "${word.word}"`,
      promptEnglish: stem,
      promptBangla: `শব্দ: ${word.word} (${word.banglaMeaning})`,
      hintBangla: `অর্থ মিলিয়ে বাক্যটি সম্পূর্ণ করুন ("${word.word}" শব্দটি ব্যবহার করুন)।`,
      expectedAnswer: word.exampleSentence || `I know how to use ${word.word} in a sentence.`,
      acceptedAnswers: [],
      explanationBangla: `উদাহরণ বাক্য: ${word.exampleSentence} (${word.banglaTranslation})`,
    };
  }

  // vocab-create-sentence fallback
  return {
    id: `ps_fb_${word.id}_${idx}`,
    domain: 'vocabulary',
    exerciseType: 'vocab-create-sentence',
    inputMode: 'text-input',
    difficulty,
    sourceId: word.id,
    sourceLabel: word.word,
    sourceMeta,
    lessonId: lesson.id,
    lessonCode: lesson.lessonCode,
    promptTitle: `Create your own sentence using "${word.word}"`,
    promptEnglish: `Target word: ${word.word}${word.partOfSpeech ? ` (${word.partOfSpeech})` : ''}`,
    promptBangla: `"${word.word}" (${word.banglaMeaning}) শব্দটি ব্যবহার করে একটি সঠিক ইংরেজি বাক্য লিখুন।`,
    hintBangla: `দৈনন্দিন জীবনের একটি সহজ পরিস্থিতি নিয়ে বাক্য লিখুন।`,
    expectedAnswer: word.exampleSentence || `This ${word.word} is very helpful for daily learning.`,
    acceptedAnswers: [],
    explanationBangla: `উদাহরণ: ${word.exampleSentence || word.word} — ${word.banglaTranslation || word.banglaMeaning}`,
  };
}

function buildStructureQuestionForEntry(
  structure: SentenceStructure,
  allStructures: SentenceStructure[],
  categoryMap: Map<string, SentenceStructureCategory>,
  preferredType: StructureExerciseType,
  difficulty: PracticeDifficulty,
  idx: number
): PracticeQuestion | null {
  const catName = categoryMap.get(structure.categoryId)?.name || 'Sentence Structure';
  const sourceMeta = `${catName} · #${String(structure.structureNumber).padStart(2, '0')}`;

  if (preferredType === 'struct-identify-structure') {
    const sample = structure.examples[0];
    const distractors = shuffleArray(
      allStructures
        .filter((s) => s.id !== structure.id)
        .map((s) => s.title)
    ).slice(0, 3);
    if (sample && distractors.length >= 1) {
      return {
        id: `ps_fb_${structure.id}_${idx}`,
        domain: 'sentence-structures',
        exerciseType: 'struct-identify-structure',
        inputMode: 'multiple-choice',
        difficulty,
        sourceId: structure.id,
        sourceLabel: structure.title,
        sourceMeta,
        categoryId: structure.categoryId,
        promptTitle: 'Identify the sentence structure used in this sentence',
        promptEnglish: sample.english,
        promptBangla: sample.bangla,
        hintBangla: 'বাক্যের মূল গঠন (Formula) লক্ষ্য করুন।',
        options: shuffleArray([structure.title, ...distractors]),
        expectedAnswer: structure.title,
        acceptedAnswers: [],
        explanationBangla: `"${sample.english}" বাক্যটি "${structure.title}" (${structure.formula}) গঠনে তৈরি।`,
        audioText: sample.english,
      };
    }
  }

  if (preferredType === 'struct-correct-mistake' && structure.commonMistakes.length > 0) {
    const mistake = structure.commonMistakes[0];
    return {
      id: `ps_fb_${structure.id}_${idx}`,
      domain: 'sentence-structures',
      exerciseType: 'struct-correct-mistake',
      inputMode: 'text-input',
      difficulty,
      sourceId: structure.id,
      sourceLabel: structure.title,
      sourceMeta,
      categoryId: structure.categoryId,
      promptTitle: 'Correct the grammatical mistake in this sentence',
      promptEnglish: mistake.incorrect,
      promptBangla: `প্যাটার্ন: ${structure.title} (${structure.banglaMeaning})`,
      hintBangla: mistake.explanationBangla,
      expectedAnswer: mistake.correct,
      acceptedAnswers: [],
      explanationBangla: mistake.explanationBangla,
    };
  }

  const mapType =
    preferredType === 'struct-bn-to-en'
      ? 'bn-to-en'
      : preferredType === 'struct-fill-blank'
        ? 'fill-blank'
        : preferredType === 'struct-complete-sentence'
          ? 'sentence-completion'
          : 'make-your-own';

  const matched =
    structure.exercises.find((e) => e.practiceType === mapType) ?? structure.exercises[0];

  if (!matched) return null;

  return {
    id: `ps_fb_${structure.id}_${idx}`,
    domain: 'sentence-structures',
    exerciseType: preferredType,
    inputMode: 'text-input',
    difficulty,
    sourceId: structure.id,
    sourceLabel: structure.title,
    sourceMeta,
    categoryId: structure.categoryId,
    promptTitle:
      preferredType === 'struct-bn-to-en'
        ? `Translate into English using "${structure.title}"`
        : preferredType === 'struct-fill-blank'
          ? 'Fill in the blank using the sentence pattern'
          : preferredType === 'struct-complete-sentence'
            ? 'Complete the sentence using the structure'
            : `Write your own sentence using "${structure.title}"`,
    promptEnglish: matched.promptEnglish,
    promptBangla: matched.promptBangla,
    hintBangla: matched.hintBangla || `Formula: ${structure.formula}`,
    expectedAnswer: matched.expectedAnswer,
    acceptedAnswers: matched.acceptedAnswers || [],
    explanationBangla: matched.explanationBangla || structure.explanationBangla,
  };
}

const VOCAB_TYPES_BY_DIFFICULTY: Record<PracticeDifficulty, VocabExerciseType[]> = {
  easy: ['vocab-en-to-bn', 'vocab-choose-word', 'vocab-fill-blank', 'vocab-synonym-antonym'],
  medium: [
    'vocab-bn-to-en',
    'vocab-fill-blank',
    'vocab-synonym-antonym',
    'vocab-choose-word',
    'vocab-en-to-bn',
  ],
  hard: [
    'vocab-bn-to-en',
    'vocab-complete-sentence',
    'vocab-create-sentence',
    'vocab-synonym-antonym',
    'vocab-fill-blank',
  ],
};

const STRUCT_TYPES_BY_DIFFICULTY: Record<PracticeDifficulty, StructureExerciseType[]> = {
  easy: ['struct-identify-structure', 'struct-fill-blank', 'struct-bn-to-en'],
  medium: ['struct-bn-to-en', 'struct-fill-blank', 'struct-correct-mistake', 'struct-identify-structure'],
  hard: ['struct-bn-to-en', 'struct-correct-mistake', 'struct-complete-sentence', 'struct-create-sentence'],
};

export function buildCurriculumFallbackSession(params: {
  category: PracticeCategory;
  questionCount: 5 | 10 | 15 | 20;
  difficulty: PracticeDifficulty;
  words: Array<{ word: VocabWord; lesson: Lesson; isWeak?: boolean }>;
  structures: SentenceStructure[];
  categories: SentenceStructureCategory[];
  weakStructureIds?: Set<string>;
}): {
  primaryQuestions: PracticeQuestion[];
  adaptiveReserve: PracticeQuestion[];
} {
  const {
    category,
    questionCount,
    difficulty,
    words,
    structures,
    categories,
    weakStructureIds = new Set<string>(),
  } = params;

  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const orderedWords = [
    ...shuffleArray(words.filter((w) => w.isWeak)),
    ...shuffleArray(words.filter((w) => !w.isWeak)),
  ];
  const orderedStructures = [
    ...shuffleArray(structures.filter((s) => weakStructureIds.has(s.id))),
    ...shuffleArray(structures.filter((s) => !weakStructureIds.has(s.id))),
  ];

  const buffer = Math.min(4, Math.max(2, Math.floor(questionCount / 3)));
  const totalTarget = questionCount + buffer;

  const built: PracticeQuestion[] = [];
  const vocabTypes = VOCAB_TYPES_BY_DIFFICULTY[difficulty];
  const structTypes = STRUCT_TYPES_BY_DIFFICULTY[difficulty];

  let wIdx = 0;
  let sIdx = 0;

  for (let i = 0; i < totalTarget * 2 && built.length < totalTarget; i++) {
    const useVocab =
      category === 'vocabulary' ||
      (category === 'mixed' &&
        (orderedStructures.length === 0 || (orderedWords.length > 0 && i % 2 === 0)));

    const stepDifficulty: PracticeDifficulty =
      i >= questionCount
        ? i % 2 === 0
          ? 'easy'
          : 'hard'
        : difficulty;

    if (useVocab && orderedWords.length > 0) {
      const entry = orderedWords[wIdx % orderedWords.length];
      wIdx++;
      const types = VOCAB_TYPES_BY_DIFFICULTY[stepDifficulty];
      const chosenType = types[(wIdx + i) % types.length] ?? vocabTypes[0];
      const q = buildVocabQuestionForEntry(entry, words, chosenType, stepDifficulty, i + 1);
      if (q) built.push(q);
    } else if (orderedStructures.length > 0) {
      const st = orderedStructures[sIdx % orderedStructures.length];
      sIdx++;
      const types = STRUCT_TYPES_BY_DIFFICULTY[stepDifficulty];
      const chosenType = types[(sIdx + i) % types.length] ?? structTypes[0];
      const q = buildStructureQuestionForEntry(
        st,
        structures,
        categoryMap,
        chosenType,
        stepDifficulty,
        i + 1
      );
      if (q) built.push(q);
    }
  }

  return {
    primaryQuestions: built.slice(0, questionCount),
    adaptiveReserve: built.slice(questionCount),
  };
}

/**
 * Picks the next question from the active deck or adaptive reserve when difficulty shifts.
 */
export function selectNextAdaptiveQuestion(params: {
  remainingPrimary: PracticeQuestion[];
  adaptiveReserve: PracticeQuestion[];
  targetDifficulty: PracticeDifficulty;
  currentDifficulty: PracticeDifficulty;
}): {
  nextQuestion: PracticeQuestion | null;
  remainingPrimary: PracticeQuestion[];
  adaptiveReserve: PracticeQuestion[];
} {
  const { remainingPrimary, adaptiveReserve, targetDifficulty, currentDifficulty } = params;

  if (remainingPrimary.length === 0) {
    return { nextQuestion: null, remainingPrimary: [], adaptiveReserve };
  }

  // If difficulty shifted from starting tier, check reserve pool first for a matching difficulty question
  if (targetDifficulty !== currentDifficulty) {
    const reserveIdx = adaptiveReserve.findIndex((q) => q.difficulty === targetDifficulty);
    if (reserveIdx >= 0) {
      const nextQuestion = adaptiveReserve[reserveIdx];
      const nextReserve = adaptiveReserve.filter((_, idx) => idx !== reserveIdx);
      // Drop last primary so total session length stays exact
      const nextPrimary = remainingPrimary.slice(0, Math.max(0, remainingPrimary.length - 1));
      return {
        nextQuestion,
        remainingPrimary: nextPrimary,
        adaptiveReserve: nextReserve,
      };
    }
  }

  const [head, ...rest] = remainingPrimary;
  return {
    nextQuestion: head,
    remainingPrimary: rest,
    adaptiveReserve,
  };
}

export function buildMistakeReviewQuestions(
  missedAttempts: PracticeQuestionAttempt[]
): PracticeQuestion[] {
  return missedAttempts.map((att, idx) => ({
    ...att.question,
    id: `ps_review_${Date.now()}_${idx + 1}`,
  }));
}
