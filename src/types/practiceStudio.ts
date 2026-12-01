export type PracticeCategory = 'vocabulary' | 'sentence-structures' | 'mixed';

export type PracticeDifficulty = 'easy' | 'medium' | 'hard';

export type VocabExerciseType =
  | 'vocab-bn-to-en'
  | 'vocab-en-to-bn'
  | 'vocab-fill-blank'
  | 'vocab-choose-word'
  | 'vocab-synonym-antonym'
  | 'vocab-complete-sentence'
  | 'vocab-create-sentence';

export type StructureExerciseType =
  | 'struct-bn-to-en'
  | 'struct-fill-blank'
  | 'struct-complete-sentence'
  | 'struct-correct-mistake'
  | 'struct-create-sentence'
  | 'struct-identify-structure';

export type PracticeExerciseType = VocabExerciseType | StructureExerciseType;

export type PracticeInputMode = 'multiple-choice' | 'text-input';

export interface PracticeQuestion {
  id: string;
  domain: 'vocabulary' | 'sentence-structures';
  exerciseType: PracticeExerciseType;
  inputMode: PracticeInputMode;
  difficulty: PracticeDifficulty;
  sourceId: string;
  sourceLabel: string;
  sourceMeta: string;
  lessonId?: string;
  lessonCode?: string;
  categoryId?: string;
  promptTitle: string;
  promptEnglish: string;
  promptBangla: string;
  hintBangla: string;
  options?: string[];
  expectedAnswer: string;
  acceptedAnswers: string[];
  explanationBangla: string;
  audioText?: string;
}

export interface PracticeAnswerFeedback {
  isCorrect: boolean;
  feedbackBangla: string;
  explanationBangla: string;
  correctAnswer: string;
  evaluationSource: 'choice' | 'exact' | 'rule' | 'semantic' | 'ai' | 'fallback';
}

export interface PracticeQuestionAttempt {
  question: PracticeQuestion;
  firstAttemptAnswer: string;
  firstAttemptCorrect: boolean;
  latestAnswer: string;
  latestCorrect: boolean;
  attemptCount: number;
  feedback: PracticeAnswerFeedback;
}

export interface PracticeMissedItemSummary {
  sourceId: string;
  domain: 'vocabulary' | 'sentence-structures';
  exerciseType: PracticeExerciseType;
  label: string;
  sourceMeta: string;
  userAnswer: string;
  correctAnswer: string;
  explanationBangla: string;
}

export interface PracticeSessionRecord {
  id: string;
  date: string;
  category: PracticeCategory;
  startingDifficulty: PracticeDifficulty;
  endingDifficulty: PracticeDifficulty;
  scopeLabel: string;
  questionCount: number;
  correctCount: number;
  incorrectCount: number;
  retriedSolvedCount: number;
  accuracy: number;
  durationSeconds: number;
  weakWordIds: string[];
  weakStructureIds: string[];
  missedItems: PracticeMissedItemSummary[];
}

export interface WeakPracticeItem {
  id: string;
  domain: 'vocabulary' | 'sentence-structures';
  label: string;
  subLabel: string;
  sourceMeta: string;
  missCount: number;
  correctStreak: number;
  lastMissedAt: string;
  lastPracticedAt: string;
}

export interface PracticeStudioProgressStore {
  version: number;
  totalAttempted: number;
  totalCorrect: number;
  sessions: PracticeSessionRecord[];
  weakWordsById: Record<string, WeakPracticeItem>;
  weakStructuresById: Record<string, WeakPracticeItem>;
}

export const PRACTICE_EXERCISE_LABELS: Record<PracticeExerciseType, string> = {
  'vocab-bn-to-en': 'Bangla Meaning → English Word',
  'vocab-en-to-bn': 'English Word → Bangla Meaning',
  'vocab-fill-blank': 'Fill in the Blank',
  'vocab-choose-word': 'Choose the Correct Word',
  'vocab-synonym-antonym': 'Synonym & Antonym',
  'vocab-complete-sentence': 'Complete the Sentence',
  'vocab-create-sentence': 'Create Your Own Sentence',
  'struct-bn-to-en': 'Bangla → English Translation',
  'struct-fill-blank': 'Structure Fill in the Blank',
  'struct-complete-sentence': 'Sentence Completion',
  'struct-correct-mistake': 'Correct the Mistake',
  'struct-create-sentence': 'Create Your Own Sentence',
  'struct-identify-structure': 'Identify the Sentence Structure',
};

export const PRACTICE_CATEGORY_LABELS: Record<PracticeCategory, string> = {
  vocabulary: 'Vocabulary Practice',
  'sentence-structures': 'Sentence Structure Practice',
  mixed: 'Mixed Practice',
};
