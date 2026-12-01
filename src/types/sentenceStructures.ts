export type SentenceDifficulty = 'beginner' | 'intermediate' | 'advanced';

export type SentencePracticeType =
  | 'bn-to-en'
  | 'fill-blank'
  | 'sentence-completion'
  | 'make-your-own';

export interface SentenceStructureCategory {
  id: string;
  slug: string;
  name: string;
  banglaName: string;
  description: string;
  displayOrder: number;
  isPublished: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface SentenceStructureExample {
  id: string;
  english: string;
  bangla: string;
  exampleOrder: number;
}

export interface SentenceStructureMistake {
  id: string;
  incorrect: string;
  correct: string;
  explanationBangla: string;
}

export interface SentenceStructureExercise {
  id: string;
  practiceType: SentencePracticeType;
  promptEnglish: string;
  promptBangla: string;
  hintBangla: string;
  expectedAnswer: string;
  acceptedAnswers: string[];
  explanationBangla: string;
  exerciseOrder: number;
}

export interface SentenceStructure {
  id: string;
  clientKey?: string;
  categoryId: string;
  structureNumber: number;
  title: string; // e.g. "I want to + V1"
  banglaMeaning: string; // e.g. "আমি ... করতে চাই।"
  explanationBangla: string;
  formula: string; // e.g. "Subject + want to + V1 + Object."
  usageNote: string;
  difficulty: SentenceDifficulty;
  examples: SentenceStructureExample[];
  commonMistakes: SentenceStructureMistake[];
  exercises: SentenceStructureExercise[];
  isPublished: boolean;
  createdAt: string;
  updatedAt: string;
}

export type StructureLearningStatus = 'not-started' | 'learning' | 'completed';

export interface PersonalStructureProgress {
  status: StructureLearningStatus;
  isFavorite: boolean;
  attempts: number;
  correctCount: number;
  lastPracticedAt?: string;
  completedAt?: string;
}

export interface SentenceStructureProgressStore {
  progressById: Record<string, PersonalStructureProgress>;
  lastViewedStructureId: string | null;
}

export interface SentenceStructureSetupStatus {
  checkedAt: string;
  ready: boolean;
  missingTables: string[];
  summary: string;
}
