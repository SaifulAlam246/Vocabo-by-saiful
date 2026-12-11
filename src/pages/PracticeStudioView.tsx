import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Award,
  BookOpen,
  CheckCircle2,
  Clock,
  Copy,
  Flame,
  HelpCircle,
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Target,
  TextQuote,
  Volume2,
  XCircle,
} from 'lucide-react';
import { ActivityStats, Lesson, PartRecord, VocabWord } from '../types/vocab';
import {
  SentenceStructure,
  SentenceStructureCategory,
} from '../types/sentenceStructures';
import {
  PRACTICE_CATEGORY_LABELS,
  PRACTICE_EXERCISE_LABELS,
  PracticeAnswerFeedback,
  PracticeCategory,
  PracticeDifficulty,
  PracticeQuestion,
  PracticeQuestionAttempt,
  PracticeSessionRecord,
  PracticeStudioProgressStore,
} from '../types/practiceStudio';
import { groupLessonsIntoParts, sortLessons } from '../utils/numbering';
import {
  buildRecommendedPracticeSession,
  computePracticeStudioDashboardStats,
} from '../utils/practiceStudioProgress';
import { evaluatePracticeQuestionSmart } from '../utils/practiceStudioEvaluator';
import { extractCaughtErrorMessage } from '../utils/apiResponse';
import {
  buildCurriculumFallbackSession,
  buildMistakeReviewQuestions,
  selectNextAdaptiveQuestion,
} from '../utils/practiceStudioFallback';
import {
  buildCategoryNameLookup,
  generatePracticeSessionWithAi,
} from '../services/aiPracticeService';
import { playPronunciation, PronunciationAccent } from '../utils/speech';

interface PracticeStudioViewProps {
  lessons: Lesson[];
  partRecords?: PartRecord[];
  lessonsPerPart: number;
  sentenceCategories: SentenceStructureCategory[];
  sentenceStructures: SentenceStructure[];
  activity: ActivityStats;
  studioProgress: PracticeStudioProgressStore;
  onCompleteSession: (
    session: PracticeSessionRecord,
    attempts: PracticeQuestionAttempt[]
  ) => void;
  onCopy: (text: string, label: string) => void;
  onNavigate?: (page: 'parts-lessons' | 'sentence-structures') => void;
}

type StudioStage = 'hub' | 'session' | 'summary';
type ScopeMode = 'all' | 'weak' | 'custom';
type QuestionCountOption = 5 | 10 | 15 | 20;

interface ActiveSessionState {
  id: string;
  isReviewDrill: boolean;
  sourceLabel: 'AI Generated' | 'Curriculum Practice' | 'Mistake Review';
  category: PracticeCategory;
  scopeLabel: string;
  startingDifficulty: PracticeDifficulty;
  currentDifficulty: PracticeDifficulty;
  difficultyShiftNote: string | null;
  totalQuestions: number;
  currentIndex: number;
  currentQuestion: PracticeQuestion;
  remainingPrimary: PracticeQuestion[];
  adaptiveReserve: PracticeQuestion[];
  attempts: PracticeQuestionAttempt[];
  consecutiveCorrect: number;
  consecutiveIncorrect: number;
  startedAtMs: number;
}

const DIFFICULTY_LABELS: Record<PracticeDifficulty, string> = {
  easy: 'Easy',
  medium: 'Medium',
  hard: 'Hard',
};

const STEP_UP_MAP: Record<PracticeDifficulty, PracticeDifficulty> = {
  easy: 'medium',
  medium: 'hard',
  hard: 'hard',
};

const STEP_DOWN_MAP: Record<PracticeDifficulty, PracticeDifficulty> = {
  easy: 'easy',
  medium: 'easy',
  hard: 'medium',
};

function formatDurationSeconds(seconds: number): string {
  const safe = Math.max(1, Math.round(seconds));
  if (safe < 60) return `${safe}s`;
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  return rem === 0 ? `${mins}m` : `${mins}m ${rem}s`;
}

function formatShortDate(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  } catch {
    return iso.slice(0, 10);
  }
}

export const PracticeStudioView: React.FC<PracticeStudioViewProps> = ({
  lessons,
  partRecords = [],
  lessonsPerPart,
  sentenceCategories,
  sentenceStructures,
  activity,
  studioProgress,
  onCompleteSession,
  onCopy,
  onNavigate,
}) => {
  const [stage, setStage] = useState<StudioStage>('hub');

  // Setup state
  const [selectedCategory, setSelectedCategory] = useState<PracticeCategory>('mixed');
  const [scopeMode, setScopeMode] = useState<ScopeMode>('all');
  const [questionCount, setQuestionCount] = useState<QuestionCountOption>(10);
  const [difficulty, setDifficulty] = useState<PracticeDifficulty>('medium');
  const [selectedPartNumbers, setSelectedPartNumbers] = useState<number[]>([]);
  const [selectedLessonIds, setSelectedLessonIds] = useState<string[]>([]);
  const [selectedStructureCategoryIds, setSelectedStructureCategoryIds] = useState<string[]>([]);
  const [customLessonFilter, setCustomLessonFilter] = useState('');
  const deferredLessonFilter = useDeferredValue(customLessonFilter);
  const [showAllCustomLessons, setShowAllCustomLessons] = useState(false);

  // Generation state
  const [isGenerating, setIsGenerating] = useState(false);
  const [generatingPhase, setGeneratingPhase] = useState('Generating Session...');
  const [generateError, setGenerateError] = useState<string | null>(null);
  const isGeneratingRef = useRef(false);
  const generateAbortRef = useRef<AbortController | null>(null);

  // Active session & current question interaction state
  const [session, setSession] = useState<ActiveSessionState | null>(null);
  const [userAnswer, setUserAnswer] = useState('');
  const [showHint, setShowHint] = useState(false);
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [currentFeedback, setCurrentFeedback] = useState<PracticeAnswerFeedback | null>(null);
  const [currentAttemptRecord, setCurrentAttemptRecord] =
    useState<PracticeQuestionAttempt | null>(null);
  const [completedSummary, setCompletedSummary] = useState<{
    sessionRecord: PracticeSessionRecord;
    attempts: PracticeQuestionAttempt[];
    sourceLabel: ActiveSessionState['sourceLabel'];
    isReviewDrill: boolean;
  } | null>(null);

  // Pronunciation state
  const [speakingAccent, setSpeakingAccent] = useState<PronunciationAccent | null>(null);
  const [speechError, setSpeechError] = useState<string | null>(null);

  const answerInputRef = useRef<HTMLTextAreaElement | null>(null);

  const sortedLessons = useMemo(() => sortLessons(lessons), [lessons]);
  const parts = useMemo(
    () => groupLessonsIntoParts(sortedLessons, lessonsPerPart, partRecords),
    [sortedLessons, lessonsPerPart, partRecords]
  );
  const categoryNameMap = useMemo(
    () => buildCategoryNameLookup(sentenceCategories),
    [sentenceCategories]
  );

  const stats = useMemo(
    () => computePracticeStudioDashboardStats(studioProgress, activity),
    [studioProgress, activity]
  );

  const recommendation = useMemo(
    () => buildRecommendedPracticeSession(studioProgress, sortedLessons, sentenceStructures),
    [studioProgress, sortedLessons, sentenceStructures]
  );

  const weakWordIds = useMemo(
    () => new Set(Object.keys(studioProgress.weakWordsById)),
    [studioProgress.weakWordsById]
  );
  const weakStructureIds = useMemo(
    () => new Set(Object.keys(studioProgress.weakStructuresById)),
    [studioProgress.weakStructuresById]
  );

  const totalPublishedWords = useMemo(
    () => sortedLessons.reduce((sum, l) => sum + l.words.length, 0),
    [sortedLessons]
  );

  // Weak items relevant to the selected category
  const relevantWeakCount = useMemo(() => {
    if (selectedCategory === 'vocabulary') return weakWordIds.size;
    if (selectedCategory === 'sentence-structures') return weakStructureIds.size;
    return weakWordIds.size + weakStructureIds.size;
  }, [selectedCategory, weakWordIds.size, weakStructureIds.size]);

  useEffect(() => {
    if (scopeMode === 'weak' && relevantWeakCount === 0) {
      setScopeMode('all');
    }
  }, [scopeMode, relevantWeakCount]);

  useEffect(() => {
    if (!isGenerating) {
      setGeneratingPhase('Generating Session...');
      return;
    }
    setGeneratingPhase('Selecting curriculum items...');
    const t1 = window.setTimeout(() => {
      setGeneratingPhase('Crafting adaptive exercises...');
    }, 2500);
    const t2 = window.setTimeout(() => {
      setGeneratingPhase('Finalizing Bangla explanations...');
    }, 8000);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [isGenerating]);

  useEffect(() => {
    return () => {
      generateAbortRef.current?.abort();
    };
  }, []);

  const filteredCustomLessons = useMemo(() => {
    const q = deferredLessonFilter.trim().toLowerCase();
    const partSet = new Set(selectedPartNumbers);
    return sortedLessons.filter((l) => {
      if (partSet.size > 0 && !partSet.has(l.partNumber)) return false;
      if (q) {
        return (
          l.lessonCode.toLowerCase().includes(q) ||
          `part ${l.partNumber}`.includes(q) ||
          l.words.some((w) => w.word.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [deferredLessonFilter, selectedPartNumbers, sortedLessons]);

  const visibleCustomLessons = useMemo(
    () => (showAllCustomLessons ? filteredCustomLessons : filteredCustomLessons.slice(0, 24)),
    [filteredCustomLessons, showAllCustomLessons]
  );

  const resolveSelectedPools = useCallback(
    (
      cat: PracticeCategory,
      mode: ScopeMode
    ): {
      words: Array<{ word: VocabWord; lesson: Lesson; isWeak?: boolean }>;
      structures: Array<{
        structure: SentenceStructure;
        categoryName?: string;
        isWeak?: boolean;
      }>;
      scopeLabel: string;
    } => {
      const includeVocab = cat === 'vocabulary' || cat === 'mixed';
      const includeStructs = cat === 'sentence-structures' || cat === 'mixed';

      let chosenLessons = sortedLessons;
      if (includeVocab && mode === 'custom') {
        const partSet = new Set(selectedPartNumbers);
        const lessonSet = new Set(selectedLessonIds);
        if (partSet.size > 0 || lessonSet.size > 0) {
          chosenLessons = sortedLessons.filter(
            (l) => partSet.has(l.partNumber) || lessonSet.has(l.id)
          );
        }
      }

      let words: Array<{ word: VocabWord; lesson: Lesson; isWeak?: boolean }> = [];
      if (includeVocab) {
        const allPairs: Array<{ word: VocabWord; lesson: Lesson; isWeak?: boolean }> = [];
        for (const lesson of chosenLessons) {
          for (const word of lesson.words) {
            allPairs.push({
              word,
              lesson,
              isWeak: weakWordIds.has(word.id),
            });
          }
        }
        if (mode === 'weak') {
          const weakOnly = allPairs.filter((p) => p.isWeak);
          words = weakOnly.length > 0 ? weakOnly : allPairs;
        } else {
          words = allPairs;
        }
      }

      let chosenStructures = sentenceStructures;
      if (includeStructs && mode === 'custom' && selectedStructureCategoryIds.length > 0) {
        const catSet = new Set(selectedStructureCategoryIds);
        chosenStructures = sentenceStructures.filter((s) => catSet.has(s.categoryId));
      }

      let structures: Array<{
        structure: SentenceStructure;
        categoryName?: string;
        isWeak?: boolean;
      }> = [];
      if (includeStructs) {
        const allMapped = chosenStructures.map((structure) => ({
          structure,
          categoryName: categoryNameMap.get(structure.categoryId),
          isWeak: weakStructureIds.has(structure.id),
        }));
        if (mode === 'weak') {
          const weakOnly = allMapped.filter((s) => s.isWeak);
          structures = weakOnly.length > 0 ? weakOnly : allMapped;
        } else {
          structures = allMapped;
        }
      }

      let scopeLabel = 'All Published Content';
      if (mode === 'weak') {
        scopeLabel = 'Weak & Mistake Focus';
      } else if (mode === 'custom') {
        const partsDesc: string[] = [];
        if (includeVocab) {
          if (selectedLessonIds.length > 0) {
            partsDesc.push(`${selectedLessonIds.length} lesson(s)`);
          } else if (selectedPartNumbers.length > 0) {
            partsDesc.push(`Part ${selectedPartNumbers.join(', ')}`);
          }
        }
        if (includeStructs && selectedStructureCategoryIds.length > 0) {
          partsDesc.push(`${selectedStructureCategoryIds.length} structure topic(s)`);
        }
        scopeLabel = partsDesc.length > 0 ? partsDesc.join(' + ') : 'Custom Selection';
      }

      return { words, structures, scopeLabel };
    },
    [
      categoryNameMap,
      selectedLessonIds,
      selectedPartNumbers,
      selectedStructureCategoryIds,
      sentenceStructures,
      sortedLessons,
      weakStructureIds,
      weakWordIds,
    ]
  );

  const launchActiveSession = useCallback(
    (params: {
      primaryQuestions: PracticeQuestion[];
      adaptiveReserve: PracticeQuestion[];
      category: PracticeCategory;
      difficulty: PracticeDifficulty;
      scopeLabel: string;
      sourceLabel: ActiveSessionState['sourceLabel'];
      isReviewDrill?: boolean;
    }) => {
      const [firstQuestion, ...restPrimary] = params.primaryQuestions;
      if (!firstQuestion) return;

      setSession({
        id: `ps_sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        isReviewDrill: Boolean(params.isReviewDrill),
        sourceLabel: params.sourceLabel,
        category: params.category,
        scopeLabel: params.scopeLabel,
        startingDifficulty: params.difficulty,
        currentDifficulty: params.difficulty,
        difficultyShiftNote: null,
        totalQuestions: params.primaryQuestions.length,
        currentIndex: 0,
        currentQuestion: firstQuestion,
        remainingPrimary: restPrimary,
        adaptiveReserve: params.adaptiveReserve,
        attempts: [],
        consecutiveCorrect: 0,
        consecutiveIncorrect: 0,
        startedAtMs: Date.now(),
      });
      setUserAnswer('');
      setShowHint(false);
      setCurrentFeedback(null);
      setCurrentAttemptRecord(null);
      setSpeechError(null);
      setCompletedSummary(null);
      setStage('session');
    },
    []
  );

  const startSessionWithConfig = useCallback(
    async (override?: {
      category: PracticeCategory;
      scopeMode: ScopeMode;
      questionCount: QuestionCountOption;
      difficulty: PracticeDifficulty;
      useFallbackOffline?: boolean;
    }) => {
      const cat = override?.category ?? selectedCategory;
      const mode = override?.scopeMode ?? scopeMode;
      const count = override?.questionCount ?? questionCount;
      const diff = override?.difficulty ?? difficulty;

      setSelectedCategory(cat);
      setScopeMode(mode);
      setQuestionCount(count);
      setDifficulty(diff);
      setGenerateError(null);

      const { words, structures, scopeLabel } = resolveSelectedPools(cat, mode);

      if (cat === 'vocabulary' && words.length === 0) {
        setGenerateError(
          'No published vocabulary words match your selected scope. Select at least one lesson.'
        );
        return;
      }
      if (cat === 'sentence-structures' && structures.length === 0) {
        setGenerateError(
          'No published sentence structures match your selected scope. Select at least one category.'
        );
        return;
      }
      if (cat === 'mixed' && words.length === 0 && structures.length === 0) {
        setGenerateError('No published vocabulary or sentence structures are available yet.');
        return;
      }

      if (override?.useFallbackOffline) {
        const fb = buildCurriculumFallbackSession({
          category: cat,
          questionCount: count,
          difficulty: diff,
          words,
          structures: structures.map((s) => s.structure),
          categories: sentenceCategories,
          weakStructureIds,
        });
        if (fb.primaryQuestions.length === 0) {
          setGenerateError('Could not build exercises from the selected curriculum items.');
          return;
        }
        launchActiveSession({
          primaryQuestions: fb.primaryQuestions,
          adaptiveReserve: fb.adaptiveReserve,
          category: cat,
          difficulty: diff,
          scopeLabel,
          sourceLabel: 'Curriculum Practice',
        });
        return;
      }

      if (isGeneratingRef.current && !override?.useFallbackOffline) {
        return;
      }

      isGeneratingRef.current = true;
      generateAbortRef.current?.abort();
      const controller = new AbortController();
      generateAbortRef.current = controller;
      setIsGenerating(true);

      try {
        const generated = await generatePracticeSessionWithAi(
          {
            category: cat,
            questionCount: count,
            difficulty: diff,
            words,
            structures,
          },
          controller.signal
        );

        launchActiveSession({
          primaryQuestions: generated.primaryQuestions,
          adaptiveReserve: generated.adaptiveReserve,
          category: cat,
          difficulty: diff,
          scopeLabel,
          sourceLabel: 'AI Generated',
        });
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setGenerateError(
          extractCaughtErrorMessage(err, 'Unable to generate AI practice questions right now.')
        );
      } finally {
        isGeneratingRef.current = false;
        setIsGenerating(false);
      }
    },
    [
      difficulty,
      launchActiveSession,
      questionCount,
      resolveSelectedPools,
      scopeMode,
      selectedCategory,
      sentenceCategories,
      weakStructureIds,
    ]
  );

  const handleSubmitAnswer = useCallback(async () => {
    if (!session || isEvaluating) return;
    if (!userAnswer.trim()) return;

    setIsEvaluating(true);
    setSpeechError(null);

    try {
      const feedback = await evaluatePracticeQuestionSmart(
        session.currentQuestion,
        userAnswer,
        { useAi: true }
      );
      setCurrentFeedback(feedback);
      setCurrentAttemptRecord((prev) => {
        if (!prev) {
          return {
            question: session.currentQuestion,
            firstAttemptAnswer: userAnswer.trim(),
            firstAttemptCorrect: feedback.isCorrect,
            latestAnswer: userAnswer.trim(),
            latestCorrect: feedback.isCorrect,
            attemptCount: 1,
            feedback,
          };
        }
        return {
          ...prev,
          latestAnswer: userAnswer.trim(),
          latestCorrect: feedback.isCorrect,
          attemptCount: prev.attemptCount + 1,
          feedback,
        };
      });
    } finally {
      setIsEvaluating(false);
    }
  }, [isEvaluating, session, userAnswer]);

  const handleTryAgain = useCallback(() => {
    setCurrentFeedback(null);
    setUserAnswer('');
    setTimeout(() => answerInputRef.current?.focus(), 40);
  }, []);

  const handleAdvanceQuestion = useCallback(() => {
    if (!session || !currentAttemptRecord) return;

    const updatedAttempts = [...session.attempts, currentAttemptRecord];

    // Adaptive difficulty progression based on first-attempt mastery
    let nextConsecCorrect = currentAttemptRecord.firstAttemptCorrect
      ? session.consecutiveCorrect + 1
      : 0;
    let nextConsecIncorrect = !currentAttemptRecord.firstAttemptCorrect
      ? session.consecutiveIncorrect + 1
      : 0;

    let nextDifficulty = session.currentDifficulty;
    let shiftNote: string | null = null;

    if (nextConsecCorrect >= 2 && session.currentDifficulty !== 'hard') {
      nextDifficulty = STEP_UP_MAP[session.currentDifficulty];
      nextConsecCorrect = 0;
      shiftNote = `Stepped up to ${DIFFICULTY_LABELS[nextDifficulty]} after strong accuracy`;
    } else if (nextConsecIncorrect >= 2 && session.currentDifficulty !== 'easy') {
      nextDifficulty = STEP_DOWN_MAP[session.currentDifficulty];
      nextConsecIncorrect = 0;
      shiftNote = `Adjusted to ${DIFFICULTY_LABELS[nextDifficulty]} to reinforce fundamentals`;
    }

    if (session.remainingPrimary.length === 0) {
      const durationSeconds = Math.max(1, Math.round((Date.now() - session.startedAtMs) / 1000));
      const correctCount = updatedAttempts.filter((a) => a.firstAttemptCorrect).length;
      const incorrectCount = updatedAttempts.length - correctCount;
      const retriedSolvedCount = updatedAttempts.filter(
        (a) => !a.firstAttemptCorrect && a.latestCorrect
      ).length;
      const accuracy =
        updatedAttempts.length > 0
          ? Math.round((correctCount / updatedAttempts.length) * 100)
          : 0;

      const missedAttempts = updatedAttempts.filter((a) => !a.firstAttemptCorrect);
      const weakWordIds = Array.from(
        new Set(
          missedAttempts
            .filter((a) => a.question.domain === 'vocabulary')
            .map((a) => a.question.sourceId)
        )
      );
      const weakStructureIdsForSummary = Array.from(
        new Set(
          missedAttempts
            .filter((a) => a.question.domain === 'sentence-structures')
            .map((a) => a.question.sourceId)
        )
      );

      const sessionRecord: PracticeSessionRecord = {
        id: session.id,
        date: new Date().toISOString(),
        category: session.category,
        startingDifficulty: session.startingDifficulty,
        endingDifficulty: nextDifficulty,
        scopeLabel: session.scopeLabel,
        questionCount: updatedAttempts.length,
        correctCount,
        incorrectCount,
        retriedSolvedCount,
        accuracy,
        durationSeconds,
        weakWordIds,
        weakStructureIds: weakStructureIdsForSummary,
        missedItems: missedAttempts.map((a) => ({
          sourceId: a.question.sourceId,
          domain: a.question.domain,
          exerciseType: a.question.exerciseType,
          label: a.question.sourceLabel,
          sourceMeta: a.question.sourceMeta,
          userAnswer: a.firstAttemptAnswer,
          correctAnswer: a.feedback.correctAnswer || a.question.expectedAnswer,
          explanationBangla: a.feedback.explanationBangla || a.question.explanationBangla,
        })),
      };

      onCompleteSession(sessionRecord, updatedAttempts);
      setCompletedSummary({
        sessionRecord,
        attempts: updatedAttempts,
        sourceLabel: session.sourceLabel,
        isReviewDrill: session.isReviewDrill,
      });
      setSession(null);
      setCurrentFeedback(null);
      setCurrentAttemptRecord(null);
      setStage('summary');
      return;
    }

    const selection = selectNextAdaptiveQuestion({
      remainingPrimary: session.remainingPrimary,
      adaptiveReserve: session.adaptiveReserve,
      targetDifficulty: nextDifficulty,
      currentDifficulty: session.currentDifficulty,
    });

    if (!selection.nextQuestion) {
      return;
    }

    setSession({
      ...session,
      currentDifficulty: nextDifficulty,
      difficultyShiftNote: shiftNote,
      currentIndex: session.currentIndex + 1,
      currentQuestion: selection.nextQuestion,
      remainingPrimary: selection.remainingPrimary,
      adaptiveReserve: selection.adaptiveReserve,
      attempts: updatedAttempts,
      consecutiveCorrect: nextConsecCorrect,
      consecutiveIncorrect: nextConsecIncorrect,
    });
    setUserAnswer('');
    setShowHint(false);
    setCurrentFeedback(null);
    setCurrentAttemptRecord(null);
    setSpeechError(null);
  }, [currentAttemptRecord, onCompleteSession, session]);

  // Keyboard shortcuts for desktop multiple choice (1-4)
  useEffect(() => {
    if (stage !== 'session' || !session || currentFeedback) return;
    const q = session.currentQuestion;
    if (q.inputMode !== 'multiple-choice' || !q.options || q.options.length === 0) return;

    const handleKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      const idx = ['1', '2', '3', '4'].indexOf(e.key);
      if (idx >= 0 && q.options && q.options[idx]) {
        setUserAnswer(q.options[idx]);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [currentFeedback, session, stage]);

  const handleSpeak = useCallback((text: string, accent: PronunciationAccent) => {
    if (!text.trim()) return;
    setSpeechError(null);
    setSpeakingAccent(accent);
    void playPronunciation(text, accent, {
      onEnd: () => setSpeakingAccent(null),
      onUnavailable: (msg) => {
        setSpeakingAccent(null);
        setSpeechError(msg);
      },
    });
  }, []);

  const togglePartSelection = (partNumber: number) => {
    setSelectedPartNumbers((prev) =>
      prev.includes(partNumber) ? prev.filter((p) => p !== partNumber) : [...prev, partNumber]
    );
  };

  const toggleLessonSelection = (lessonId: string) => {
    setSelectedLessonIds((prev) =>
      prev.includes(lessonId) ? prev.filter((id) => id !== lessonId) : [...prev, lessonId]
    );
  };

  const toggleStructureCategorySelection = (catId: string) => {
    setSelectedStructureCategoryIds((prev) =>
      prev.includes(catId) ? prev.filter((id) => id !== catId) : [...prev, catId]
    );
  };

  // ============================================================================
  // STAGE 3: SUMMARY VIEW
  // ============================================================================
  if (stage === 'summary' && completedSummary) {
    const { sessionRecord, attempts, sourceLabel } = completedSummary;
    const missedAttempts = attempts.filter((a) => !a.firstAttemptCorrect);
    const hasMistakes = missedAttempts.length > 0;

    const nextRecommendationTitle = hasMistakes
      ? `Review ${missedAttempts.length} Missed Question${missedAttempts.length === 1 ? '' : 's'}`
      : sessionRecord.accuracy >= 85 && sessionRecord.endingDifficulty !== 'hard'
        ? `Level Up to ${DIFFICULTY_LABELS[STEP_UP_MAP[sessionRecord.endingDifficulty]]} Mixed Practice`
        : 'Continue Daily Mixed Practice';

    const nextRecommendationDesc = hasMistakes
      ? 'Immediately drill the exact questions you missed to lock in the correct wording and Bangla rules.'
      : sessionRecord.accuracy >= 85
        ? 'Your accuracy is strong! Challenge yourself with harder prompts and open-ended sentence creation.'
        : 'Keep building fluency with another focused set across vocabulary and sentence structures.';

    return (
      <div className="space-y-6 max-w-4xl mx-auto">
        <section className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-6 sm:p-8">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
            <div>
              <div className="text-xs font-semibold uppercase tracking-[0.08em] text-blue-700 dark:text-blue-400">
                Session Complete · {sourceLabel} · {PRACTICE_CATEGORY_LABELS[sessionRecord.category]}
              </div>
              <h1 className="mt-2 font-display font-bold text-2xl sm:text-3xl tracking-tight text-slate-900 dark:text-slate-100">
                {sessionRecord.accuracy >= 80
                  ? 'Excellent Practice Performance!'
                  : sessionRecord.accuracy >= 50
                    ? 'Solid Effort — Keep Practicing!'
                    : 'Great Start — Review & Grow!'}
              </h1>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300">
                Scope: {sessionRecord.scopeLabel} · Difficulty:{' '}
                {DIFFICULTY_LABELS[sessionRecord.startingDifficulty]}
                {sessionRecord.startingDifficulty !== sessionRecord.endingDifficulty
                  ? ` → ${DIFFICULTY_LABELS[sessionRecord.endingDifficulty]}`
                  : ''}{' '}
                · Time spent: {formatDurationSeconds(sessionRecord.durationSeconds)}
              </p>
            </div>

            <div className="shrink-0 flex items-center gap-2 text-emerald-700 dark:text-emerald-400 font-display font-bold text-3xl sm:text-4xl tabular-nums">
              <Award className="w-7 h-7 shrink-0" />
              <span>{sessionRecord.accuracy}%</span>
            </div>
          </div>

          <div className="mt-6 rounded-xl border border-stone-200/90 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-stone-200/80 dark:divide-slate-800">
            <div className="p-4">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Total Questions
              </div>
              <div className="mt-1 font-mono-num text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {sessionRecord.questionCount}
              </div>
            </div>
            <div className="p-4">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                First-Try Correct
              </div>
              <div className="mt-1 font-mono-num text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                {sessionRecord.correctCount}
              </div>
            </div>
            <div className="p-4">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Needs Review
              </div>
              <div className="mt-1 font-mono-num text-2xl font-bold text-rose-600 dark:text-rose-400 tabular-nums">
                {sessionRecord.incorrectCount}
              </div>
            </div>
            <div className="p-4">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Time Spent
              </div>
              <div className="mt-1 font-mono-num text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {formatDurationSeconds(sessionRecord.durationSeconds)}
              </div>
            </div>
          </div>

          {sessionRecord.retriedSolvedCount > 0 && (
            <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
              You also corrected {sessionRecord.retriedSolvedCount} missed item
              {sessionRecord.retriedSolvedCount === 1 ? '' : 's'} using Try Again during the session.
            </p>
          )}

          <div className="mt-6 flex flex-wrap items-center gap-3">
            {hasMistakes && (
              <button
                type="button"
                onClick={() => {
                  const reviewQs = buildMistakeReviewQuestions(missedAttempts);
                  launchActiveSession({
                    primaryQuestions: reviewQs,
                    adaptiveReserve: [],
                    category: sessionRecord.category,
                    difficulty: sessionRecord.endingDifficulty,
                    scopeLabel: 'Mistake Review Drill',
                    sourceLabel: 'Mistake Review',
                    isReviewDrill: true,
                  });
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[44px] rounded-lg text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Review Mistakes ({missedAttempts.length})</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void startSessionWithConfig()}
              className={`inline-flex items-center gap-2 px-5 py-2.5 min-h-[44px] rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
                hasMistakes
                  ? 'border border-stone-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-stone-50 dark:hover:bg-slate-800'
                  : 'bg-blue-700 text-white hover:bg-blue-800'
              }`}
            >
              <RefreshCw className="w-4 h-4" />
              <span>Practice Again</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setCompletedSummary(null);
                setStage('hub');
              }}
              className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg text-sm font-medium border border-stone-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Return to Practice Studio</span>
            </button>
          </div>
        </section>

        {/* Recommended Next Practice */}
        <section className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="min-w-0">
            <div className="text-xs font-semibold uppercase tracking-[0.08em] text-blue-700 dark:text-blue-400">
              Recommended Next Step
            </div>
            <h2 className="mt-1 font-display font-semibold text-base sm:text-lg text-slate-900 dark:text-slate-100">
              {nextRecommendationTitle}
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
              {nextRecommendationDesc}
            </p>
          </div>
          {!hasMistakes && (
            <button
              type="button"
              onClick={() =>
                void startSessionWithConfig({
                  category: 'mixed',
                  scopeMode: 'all',
                  questionCount: 10,
                  difficulty:
                    sessionRecord.accuracy >= 85
                      ? STEP_UP_MAP[sessionRecord.endingDifficulty]
                      : sessionRecord.endingDifficulty,
                })
              }
              className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg text-sm font-semibold bg-stone-900 text-white dark:bg-slate-100 dark:text-slate-900 hover:opacity-90 transition-opacity shrink-0 whitespace-nowrap"
            >
              <span>Start Next Set</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
        </section>

        {/* Areas Needing Improvement & Incorrect Breakdown */}
        {hasMistakes && (
          <section className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display font-semibold text-base sm:text-lg text-slate-900 dark:text-slate-100">
                  Incorrect Questions Breakdown
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  These items have been prioritized in your Weak Focus list for future sessions.
                </p>
              </div>
              <span className="text-xs font-mono-num text-slate-500 dark:text-slate-400">
                {missedAttempts.length} item{missedAttempts.length === 1 ? '' : 's'}
              </span>
            </div>

            <div className="divide-y divide-stone-200/80 dark:divide-slate-800">
              {missedAttempts.map((att, idx) => (
                <div key={`${att.question.id}_${idx}`} className="py-4 first:pt-1 last:pb-1 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {att.question.sourceLabel}
                      </span>{' '}
                      · {PRACTICE_EXERCISE_LABELS[att.question.exerciseType]} ·{' '}
                      {att.question.sourceMeta}
                    </div>
                    {att.latestCorrect && (
                      <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                        Solved on retry
                      </span>
                    )}
                  </div>

                  {att.question.promptEnglish && (
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {att.question.promptEnglish}
                    </p>
                  )}
                  {att.question.promptBangla && (
                    <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                      {att.question.promptBangla}
                    </p>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 text-xs sm:text-sm">
                    <div className="rounded-lg bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200/80 dark:border-rose-900/50 px-3 py-2">
                      <span className="font-semibold text-rose-700 dark:text-rose-300">
                        Your Answer:{' '}
                      </span>
                      <span className="text-slate-800 dark:text-slate-200">
                        {att.firstAttemptAnswer}
                      </span>
                    </div>
                    <div className="rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900/50 px-3 py-2">
                      <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                        Model Answer:{' '}
                      </span>
                      <span className="text-slate-800 dark:text-slate-200">
                        {att.feedback.correctAnswer || att.question.expectedAnswer}
                      </span>
                    </div>
                  </div>

                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                    {att.feedback.explanationBangla || att.question.explanationBangla}
                  </p>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    );
  }

  // ============================================================================
  // STAGE 2: ONE-QUESTION-AT-A-TIME PRACTICE SESSION
  // ============================================================================
  if (stage === 'session' && session) {
    const q = session.currentQuestion;
    const progressPercent = Math.round(
      ((session.currentIndex + (currentFeedback ? 1 : 0)) / session.totalQuestions) * 100
    );
    const answeredCount = session.attempts.length + (currentAttemptRecord ? 1 : 0);
    const liveCorrectCount =
      session.attempts.filter((a) => a.firstAttemptCorrect).length +
      (currentAttemptRecord?.firstAttemptCorrect ? 1 : 0);
    const isLastQuestion = session.remainingPrimary.length === 0;
    const hasAudioPrompt = Boolean(q.audioText && q.audioText.trim());
    const domainLabel =
      q.domain === 'vocabulary' ? 'Vocabulary' : 'Sentence Structure';

    return (
      <div className="space-y-5 max-w-3xl mx-auto">
        {/* Session Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setSession(null);
                setCurrentFeedback(null);
                setCurrentAttemptRecord(null);
                setStage('hub');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg text-xs sm:text-sm font-medium border border-stone-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Exit</span>
            </button>

            <div>
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {session.sourceLabel} · {PRACTICE_CATEGORY_LABELS[session.category]}
              </div>
              <div className="font-display font-bold text-sm sm:text-base text-slate-900 dark:text-slate-100 tabular-nums">
                Question {session.currentIndex + 1} of {session.totalQuestions}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-4 text-xs sm:text-sm tabular-nums">
            <div className="text-slate-600 dark:text-slate-300">
              Level:{' '}
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {DIFFICULTY_LABELS[session.currentDifficulty]}
              </span>
            </div>
            <div className="font-mono-num font-semibold text-blue-700 dark:text-blue-400">
              Score: {liveCorrectCount}/{answeredCount}
            </div>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="space-y-1.5">
          <div className="h-2 w-full rounded-full bg-stone-200/90 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-blue-700 dark:bg-blue-500 transition-all duration-300"
              style={{ width: `${Math.max(4, progressPercent)}%` }}
            />
          </div>
          {session.difficultyShiftNote && (
            <p className="text-xs text-blue-700 dark:text-blue-400 font-medium">
              {session.difficultyShiftNote}
            </p>
          )}
        </div>

        {/* Single Question Card */}
        <section className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-5 sm:p-8 space-y-5 shadow-xs">
          {/* Unboxed Metadata Line */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <div>
              <span className="font-semibold text-blue-700 dark:text-blue-400">
                {domainLabel}
              </span>{' '}
              · <span>{PRACTICE_EXERCISE_LABELS[q.exerciseType]}</span>
              {q.sourceMeta ? ` · ${q.sourceMeta}` : ''}
            </div>

            {hasAudioPrompt && q.audioText && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleSpeak(q.audioText!, 'en-US')}
                  className={`inline-flex items-center gap-1 px-3 py-1.5 min-h-[44px] sm:min-h-[36px] rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                    speakingAccent === 'en-US'
                      ? 'border-blue-600 bg-blue-50 text-blue-800 dark:bg-blue-950/40 dark:text-blue-300'
                      : 'border-stone-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>US</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSpeak(q.audioText!, 'en-GB')}
                  className={`inline-flex items-center gap-1 px-3 py-1.5 min-h-[44px] sm:min-h-[36px] rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                    speakingAccent === 'en-GB'
                      ? 'border-blue-600 bg-blue-50 text-blue-800 dark:bg-blue-950/40 dark:text-blue-300'
                      : 'border-stone-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>UK</span>
                </button>
              </div>
            )}
          </div>

          {speechError && (
            <div className="rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
              {speechError}
            </div>
          )}

          {/* Question Prompt */}
          <div className="space-y-2.5">
            <h2 className="font-display font-semibold text-base sm:text-lg text-slate-900 dark:text-slate-100">
              {q.promptTitle}
            </h2>

            {q.promptEnglish && (
              <div className="rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 px-4 py-3.5">
                <p className="font-display font-semibold text-lg sm:text-xl text-slate-900 dark:text-slate-100 leading-snug">
                  {q.promptEnglish}
                </p>
              </div>
            )}

            {q.promptBangla && (
              <p className="text-base sm:text-lg text-slate-700 dark:text-slate-200 leading-relaxed font-medium">
                {q.promptBangla}
              </p>
            )}
          </div>

          {/* Optional Hint Toggle */}
          {q.hintBangla && (
            <div>
              <button
                type="button"
                onClick={() => setShowHint((prev) => !prev)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline min-h-[44px] sm:min-h-[36px]"
              >
                <HelpCircle className="w-3.5 h-3.5" />
                <span>{showHint ? 'Hide Hint' : 'Show Hint'}</span>
              </button>
              {showHint && (
                <p className="mt-1.5 rounded-lg bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-900/50 px-3.5 py-2.5 text-xs sm:text-sm text-blue-900 dark:text-blue-200">
                  {q.hintBangla}
                </p>
              )}
            </div>
          )}

          {/* Answer Input Area */}
          {q.inputMode === 'multiple-choice' && q.options && q.options.length > 0 ? (
            <div className="space-y-2.5 pt-1">
              {q.options.map((opt, idx) => {
                const isSelected = userAnswer === opt;
                const isRevealedCorrect =
                  Boolean(currentFeedback) &&
                  opt.trim().toLowerCase() === q.expectedAnswer.trim().toLowerCase();
                const isRevealedWrongSelection =
                  Boolean(currentFeedback) && isSelected && !currentFeedback?.isCorrect;

                let btnStyle =
                  'border-stone-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-800 dark:text-slate-100 hover:border-blue-600/60 dark:hover:border-blue-500';
                if (isRevealedCorrect) {
                  btnStyle =
                    'border-emerald-500 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200';
                } else if (isRevealedWrongSelection) {
                  btnStyle =
                    'border-rose-500 bg-rose-50/80 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200';
                } else if (isSelected) {
                  btnStyle =
                    'border-blue-700 bg-blue-50/80 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200 ring-1 ring-blue-700';
                }

                return (
                  <button
                    key={`${q.id}_opt_${idx}`}
                    type="button"
                    disabled={Boolean(currentFeedback) || isEvaluating}
                    onClick={() => setUserAnswer(opt)}
                    className={`w-full flex items-center gap-3 px-4 py-3.5 min-h-[48px] rounded-xl border text-left text-sm sm:text-base font-medium transition-colors ${btnStyle}`}
                  >
                    <span className="w-7 h-7 rounded-md bg-stone-100 dark:bg-slate-800 text-xs font-mono-num font-bold flex items-center justify-center shrink-0 text-slate-600 dark:text-slate-300">
                      {String.fromCharCode(65 + idx)}
                    </span>
                    <span className="flex-1">{opt}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="space-y-2 pt-1">
              <label
                htmlFor="practice-studio-answer-input"
                className="block text-xs font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400"
              >
                Your Answer
              </label>
              <textarea
                id="practice-studio-answer-input"
                ref={answerInputRef}
                rows={2}
                value={userAnswer}
                disabled={Boolean(currentFeedback) || isEvaluating}
                onChange={(e) => setUserAnswer(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    if (!currentFeedback && userAnswer.trim()) {
                      void handleSubmitAnswer();
                    }
                  }
                }}
                placeholder="Type your English answer here..."
                className="w-full rounded-xl bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200 dark:border-slate-700 px-4 py-3 text-base text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700 disabled:opacity-75 resize-none"
              />
            </div>
          )}

          {/* Submit CTA (only before feedback) */}
          {!currentFeedback && (
            <div className="pt-1 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs text-slate-400 dark:text-slate-500">
                {q.inputMode === 'multiple-choice'
                  ? 'Select one option, then click Submit Answer.'
                  : 'Press Enter or click Submit Answer to check.'}
              </span>
              <button
                type="button"
                disabled={!userAnswer.trim() || isEvaluating}
                onClick={() => void handleSubmitAnswer()}
                className="inline-flex items-center justify-center gap-2 px-6 py-3 min-h-[48px] w-full sm:w-auto rounded-xl text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
              >
                {isEvaluating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Checking Answer...</span>
                  </>
                ) : (
                  <span>Submit Answer</span>
                )}
              </button>
            </div>
          )}

          {/* Post-Submit Feedback Panel (strictly revealed after Submit) */}
          {currentFeedback && (
            <div
              className={`rounded-xl border p-4 sm:p-5 space-y-3 ${
                currentFeedback.isCorrect
                  ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/60'
                  : 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900/60'
              }`}
            >
              <div className="flex items-start gap-3">
                {currentFeedback.isCorrect ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 flex-1 space-y-1.5">
                  <p
                    className={`font-semibold text-sm sm:text-base ${
                      currentFeedback.isCorrect
                        ? 'text-emerald-900 dark:text-emerald-200'
                        : 'text-rose-900 dark:text-rose-200'
                    }`}
                  >
                    {currentFeedback.feedbackBangla}
                  </p>
                  {currentFeedback.explanationBangla && (
                    <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                      {currentFeedback.explanationBangla}
                    </p>
                  )}
                </div>
              </div>

              {(!currentFeedback.isCorrect ||
                currentFeedback.correctAnswer.trim().toLowerCase() !==
                  userAnswer.trim().toLowerCase()) &&
                currentFeedback.correctAnswer && (
                  <div className="rounded-lg bg-white/90 dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-xs font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
                        Model Answer
                      </span>
                      <p className="text-sm sm:text-base font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                        {currentFeedback.correctAnswer}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {q.exerciseType !== 'vocab-en-to-bn' && (
                        <button
                          type="button"
                          onClick={() => handleSpeak(currentFeedback.correctAnswer, 'en-US')}
                          aria-label="Listen to model answer"
                          className="inline-flex items-center justify-center w-11 h-11 sm:w-9 sm:h-9 rounded-lg border border-stone-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-stone-50 dark:hover:bg-slate-800"
                        >
                          <Volume2 className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onCopy(currentFeedback.correctAnswer, 'Model answer')}
                        aria-label="Copy model answer"
                        className="inline-flex items-center justify-center w-11 h-11 sm:w-9 sm:h-9 rounded-lg border border-stone-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-stone-50 dark:hover:bg-slate-800"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <button
                  type="button"
                  onClick={handleTryAgain}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-lg text-sm font-medium border border-stone-300 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>Try Again</span>
                </button>

                <button
                  type="button"
                  onClick={handleAdvanceQuestion}
                  className="inline-flex items-center justify-center gap-2 px-6 py-2.5 min-h-[48px] rounded-xl text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 transition-colors whitespace-nowrap ml-auto"
                >
                  <span>{isLastQuestion ? 'View Summary' : 'Next Question'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    );
  }

  // ============================================================================
  // STAGE 1: PRACTICE STUDIO DASHBOARD & SESSION SETUP HUB
  // ============================================================================
  const categoryOptions: Array<{
    id: PracticeCategory;
    title: string;
    subtitle: string;
    availability: string;
    icon: React.FC<{ className?: string }>;
  }> = [
    {
      id: 'vocabulary',
      title: 'Vocabulary Practice',
      subtitle: 'Meanings, context blanks, synonyms, antonyms & sentence creation',
      availability: `${totalPublishedWords} published words`,
      icon: BookOpen,
    },
    {
      id: 'sentence-structures',
      title: 'Sentence Structure Practice',
      subtitle: 'Translations, mistake fixes, completions & pattern recognition',
      availability: `${sentenceStructures.length} published structures`,
      icon: TextQuote,
    },
    {
      id: 'mixed',
      title: 'Mixed Practice',
      subtitle: 'Combined active recall across Oxford words and sentence patterns',
      availability: `${totalPublishedWords + sentenceStructures.length} total items`,
      icon: Layers,
    },
  ];

  const showVocabPickers =
    scopeMode === 'custom' &&
    (selectedCategory === 'vocabulary' || selectedCategory === 'mixed');
  const showStructurePickers =
    scopeMode === 'custom' &&
    (selectedCategory === 'sentence-structures' || selectedCategory === 'mixed');

  return (
    <div className="space-y-6">
      {/* Studio Header */}
      <section className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-6 sm:p-8">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
          <div className="max-w-2xl">
            <div className="text-xs font-semibold uppercase tracking-[0.08em] text-blue-700 dark:text-blue-400">
              AI Practice Studio · Interactive Active Recall
            </div>
            <h1 className="mt-2 font-display font-bold text-2xl sm:text-3xl tracking-tight text-slate-900 dark:text-slate-100">
              Practice Vocabulary &amp; Sentence Structures
            </h1>
            <p className="mt-2 text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
              Generate tailored exercises from your published lessons and sentence patterns with smart
              answer checking, Bangla feedback, and adaptive difficulty.
            </p>
          </div>

          <button
            type="button"
            disabled={isGenerating}
            onClick={() =>
              void startSessionWithConfig({
                category: recommendation.category,
                scopeMode: recommendation.useWeakFocus ? 'weak' : 'all',
                questionCount: recommendation.questionCount,
                difficulty: recommendation.difficulty,
              })
            }
            className="inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[48px] rounded-xl text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 transition-colors shrink-0 whitespace-nowrap"
          >
            <Sparkles className="w-4 h-4" />
            <span>Start Recommended ({recommendation.questionCount} Qs)</span>
          </button>
        </div>

        {/* Studio Metrics Strip */}
        <div className="mt-6 rounded-xl border border-stone-200/90 dark:border-slate-800 grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 sm:divide-x divide-stone-200/80 dark:divide-slate-800">
          <div className="p-4">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Questions Attempted
            </div>
            <div className="mt-1 font-mono-num text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {stats.totalAttempted}
            </div>
          </div>

          <div className="p-4">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Correct Answers
            </div>
            <div className="mt-1 font-mono-num text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
              {stats.totalCorrect}
            </div>
          </div>

          <div className="p-4">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Practice Accuracy
            </div>
            <div className="mt-1 font-mono-num text-2xl font-bold text-blue-700 dark:text-blue-400 tabular-nums">
              {stats.totalAttempted > 0 ? `${stats.accuracyPercent}%` : '—'}
            </div>
          </div>

          <div className="p-4">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Flame className="w-3.5 h-3.5 text-amber-500" />
              <span>Learning Streak</span>
            </div>
            <div className="mt-1 font-mono-num text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {stats.hasReliableStreak ? `${stats.currentStreak}d` : '0d'}
            </div>
          </div>
        </div>
      </section>

      {/* Recommended Session Banner */}
      <section className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="min-w-0">
          <div className="text-xs font-semibold uppercase tracking-[0.08em] text-blue-700 dark:text-blue-400">
            Recommended Practice Session
          </div>
          <h2 className="mt-1 font-display font-semibold text-base sm:text-lg text-slate-900 dark:text-slate-100">
            {recommendation.title}
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            {recommendation.description}
          </p>
        </div>
        <div className="text-xs text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
          {PRACTICE_CATEGORY_LABELS[recommendation.category]} · {recommendation.questionCount}{' '}
          questions · {DIFFICULTY_LABELS[recommendation.difficulty]}
        </div>
      </section>

      {/* Main 12-Col Setup + Insights Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 7 cols: Practice Session Setup */}
        <section className="lg:col-span-7 rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-5 sm:p-6 space-y-6">
          <div>
            <h2 className="font-display font-semibold text-lg text-slate-900 dark:text-slate-100">
              Configure Practice Session
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              Questions are drawn strictly from published lessons and sentence structures.
            </p>
          </div>

          {/* 1. Category Selection */}
          <div className="space-y-2.5">
            <div className="text-xs font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
              1. Practice Category
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {categoryOptions.map((opt) => {
                const Icon = opt.icon;
                const active = selectedCategory === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSelectedCategory(opt.id)}
                    className={`rounded-xl border p-4 text-left transition-colors min-h-[44px] ${
                      active
                        ? 'border-blue-700 bg-blue-50/70 dark:bg-blue-950/30 ring-1 ring-blue-700'
                        : 'border-stone-200 dark:border-slate-800 hover:border-blue-600/50 dark:hover:border-blue-600/60'
                    }`}
                  >
                    <div className="flex items-center gap-2 text-blue-700 dark:text-blue-400">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">
                        {opt.title}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {opt.subtitle}
                    </p>
                    <div className="mt-2 text-[11px] font-mono-num text-slate-500 dark:text-slate-400">
                      {opt.availability}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Content Scope */}
          <div className="space-y-3">
            <div className="text-xs font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
              2. Content Scope
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => setScopeMode('all')}
                className={`px-3.5 py-2.5 min-h-[44px] rounded-lg border text-sm font-medium text-left transition-colors ${
                  scopeMode === 'all'
                    ? 'border-blue-700 bg-blue-50/70 dark:bg-blue-950/30 text-blue-900 dark:text-blue-200'
                    : 'border-stone-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-stone-50 dark:hover:bg-slate-800/60'
                }`}
              >
                All Published Content
              </button>

              <button
                type="button"
                disabled={relevantWeakCount === 0}
                onClick={() => setScopeMode('weak')}
                className={`px-3.5 py-2.5 min-h-[44px] rounded-lg border text-sm font-medium text-left transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                  scopeMode === 'weak'
                    ? 'border-blue-700 bg-blue-50/70 dark:bg-blue-950/30 text-blue-900 dark:text-blue-200'
                    : 'border-stone-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-stone-50 dark:hover:bg-slate-800/60'
                }`}
              >
                Weak Focus ({relevantWeakCount})
              </button>

              <button
                type="button"
                onClick={() => setScopeMode('custom')}
                className={`px-3.5 py-2.5 min-h-[44px] rounded-lg border text-sm font-medium text-left transition-colors ${
                  scopeMode === 'custom'
                    ? 'border-blue-700 bg-blue-50/70 dark:bg-blue-950/30 text-blue-900 dark:text-blue-200'
                    : 'border-stone-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-stone-50 dark:hover:bg-slate-800/60'
                }`}
              >
                Select Specific
              </button>
            </div>

            {/* Specific Pickers */}
            {scopeMode === 'custom' && (
              <div className="rounded-xl bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 p-4 space-y-4">
                {showVocabPickers && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Parts &amp; Lessons ({sortedLessons.length})
                      </span>
                      {(selectedPartNumbers.length > 0 || selectedLessonIds.length > 0 || customLessonFilter.trim()) && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPartNumbers([]);
                            setSelectedLessonIds([]);
                            setCustomLessonFilter('');
                          }}
                          className="min-h-[36px] px-2 text-xs text-blue-700 dark:text-blue-400 hover:underline"
                        >
                          Reset to all lessons
                        </button>
                      )}
                    </div>

                    {parts.length > 0 && (
                      <div className="flex flex-wrap gap-2 max-h-28 overflow-y-auto pr-1">
                        {parts.map((p) => {
                          const active = selectedPartNumbers.includes(p.partNumber);
                          return (
                            <button
                              key={p.partNumber}
                              type="button"
                              onClick={() => togglePartSelection(p.partNumber)}
                              className={`px-3 py-1.5 min-h-[40px] sm:min-h-[36px] rounded-lg border text-xs font-medium transition-colors ${
                                active
                                  ? 'border-blue-700 bg-blue-700 text-white'
                                  : 'border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              Part {p.partNumber} ({p.lessons.length})
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {sortedLessons.length > 12 && (
                      <input
                        type="search"
                        value={customLessonFilter}
                        onChange={(e) => {
                          setCustomLessonFilter(e.target.value);
                          setShowAllCustomLessons(false);
                        }}
                        placeholder="Quick filter lessons (e.g. 1.2 or word)..."
                        aria-label="Quick filter lessons"
                        className="w-full px-3 py-2 min-h-[42px] rounded-lg bg-white dark:bg-[#111827] border border-stone-200 dark:border-slate-700 text-base sm:text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    )}

                    {filteredCustomLessons.length > 0 ? (
                      <div className="space-y-2">
                        <div className="max-h-40 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 gap-2 pr-1">
                          {visibleCustomLessons.map((lesson) => {
                            const checked = selectedLessonIds.includes(lesson.id);
                            return (
                              <label
                                key={lesson.id}
                                className={`flex items-center gap-2 px-2.5 py-2 min-h-[42px] sm:min-h-[36px] rounded-lg border text-xs cursor-pointer transition-colors ${
                                  checked
                                    ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30 text-blue-900 dark:text-blue-200'
                                    : 'border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleLessonSelection(lesson.id)}
                                  className="rounded border-stone-300 text-blue-700 focus:ring-blue-700"
                                />
                                <span className="truncate">
                                  L{lesson.lessonCode} ({lesson.words.length}w)
                                </span>
                              </label>
                            );
                          })}
                        </div>
                        {filteredCustomLessons.length > 24 && (
                          <button
                            type="button"
                            onClick={() => setShowAllCustomLessons((v) => !v)}
                            className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline min-h-[36px]"
                          >
                            {showAllCustomLessons
                              ? 'Show fewer lessons'
                              : `Show all ${filteredCustomLessons.length} matching lessons`}
                          </button>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">
                        No lessons matched.{' '}
                        {onNavigate && (
                          <button
                            type="button"
                            onClick={() => onNavigate('parts-lessons')}
                            className="text-blue-700 dark:text-blue-400 underline"
                          >
                            Browse lessons
                          </button>
                        )}
                      </p>
                    )}
                  </div>
                )}

                {showStructurePickers && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Sentence Structure Categories
                      </span>
                      {selectedStructureCategoryIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedStructureCategoryIds([])}
                          className="text-xs text-blue-700 dark:text-blue-400 hover:underline"
                        >
                          Reset to all topics
                        </button>
                      )}
                    </div>

                    <div className="max-h-36 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-2 pr-1">
                      {sentenceCategories.map((cat) => {
                        const count = sentenceStructures.filter((s) => s.categoryId === cat.id).length;
                        if (count === 0) return null;
                        const checked = selectedStructureCategoryIds.includes(cat.id);
                        return (
                          <label
                            key={cat.id}
                            className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                              checked
                                ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30 text-blue-900 dark:text-blue-200'
                                : 'border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleStructureCategorySelection(cat.id)}
                              className="rounded border-stone-300 text-blue-700 focus:ring-blue-700"
                            />
                            <span className="truncate">
                              {cat.name} ({count})
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 3. Question Count & Difficulty */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="text-xs font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
                3. Number of Questions
              </div>
              <div className="grid grid-cols-4 gap-2">
                {([5, 10, 15, 20] as QuestionCountOption[]).map((count) => (
                  <button
                    key={count}
                    type="button"
                    onClick={() => setQuestionCount(count)}
                    className={`py-2.5 min-h-[44px] rounded-lg border font-mono-num text-sm font-semibold transition-colors ${
                      questionCount === count
                        ? 'border-blue-700 bg-blue-700 text-white'
                        : 'border-stone-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {count}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
                4. Starting Difficulty
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(['easy', 'medium', 'hard'] as PracticeDifficulty[]).map((level) => (
                  <button
                    key={level}
                    type="button"
                    onClick={() => setDifficulty(level)}
                    className={`py-2.5 min-h-[44px] rounded-lg border text-sm font-semibold transition-colors ${
                      difficulty === level
                        ? 'border-blue-700 bg-blue-700 text-white'
                        : 'border-stone-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {DIFFICULTY_LABELS[level]}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Error Alert with Honest Retry & Explicit Curriculum Fallback */}
          {generateError && (
            <div className="rounded-xl bg-amber-50/90 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-900/60 p-4 space-y-3">
              <div className="flex items-start gap-2.5 text-sm text-amber-900 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{generateError}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void startSessionWithConfig()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[44px] sm:min-h-[40px] rounded-lg text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Retry AI</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void startSessionWithConfig({
                      category: selectedCategory,
                      scopeMode,
                      questionCount,
                      difficulty,
                      useFallbackOffline: true,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[44px] sm:min-h-[40px] rounded-lg text-xs font-semibold border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 hover:bg-amber-100/70 dark:hover:bg-amber-900/40 whitespace-nowrap"
                >
                  <Target className="w-3.5 h-3.5" />
                  <span>Practice with Offline Curriculum Exercises</span>
                </button>
              </div>
            </div>
          )}

          {/* Start Practice CTA */}
          <div className="pt-1 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Adaptive engine adjusts difficulty smoothly as you answer.
            </span>
            <button
              type="button"
              disabled={isGenerating}
              onClick={() => void startSessionWithConfig()}
              className="inline-flex items-center justify-center gap-2 px-6 py-3 min-h-[48px] w-full sm:w-auto rounded-xl text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{generatingPhase}</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>Start AI Practice Session</span>
                </>
              )}
            </button>
          </div>
        </section>

        {/* Right 5 cols: Weak Items + Recent Activity */}
        <div className="lg:col-span-5 space-y-6">
          {/* Weak Words & Structures */}
          <section className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-display font-semibold text-base sm:text-lg text-slate-900 dark:text-slate-100">
                  Needs Attention
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Items missed in previous practice sessions
                </p>
              </div>
              {stats.weakWords.length + stats.weakStructures.length > 0 && (
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={() =>
                    void startSessionWithConfig({
                      category:
                        stats.weakWords.length > 0 && stats.weakStructures.length > 0
                          ? 'mixed'
                          : stats.weakWords.length > 0
                            ? 'vocabulary'
                            : 'sentence-structures',
                      scopeMode: 'weak',
                      questionCount: 5,
                      difficulty: 'medium',
                    })
                  }
                  className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
                >
                  Drill Weak Items
                </button>
              )}
            </div>

            {stats.weakWords.length === 0 && stats.weakStructures.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-4 text-center">
                No weak words or structures flagged yet. Any missed questions will appear here
                automatically for targeted practice.
              </p>
            ) : (
              <div className="divide-y divide-stone-200/70 dark:divide-slate-800">
                {[...stats.weakWords.slice(0, 4), ...stats.weakStructures.slice(0, 4)].map(
                  (item) => (
                    <div
                      key={`${item.domain}_${item.id}`}
                      className="py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {item.label}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {item.domain === 'vocabulary' ? 'Vocabulary' : 'Structure'} ·{' '}
                          {item.sourceMeta}
                        </div>
                      </div>
                      <span className="text-xs font-mono-num font-semibold text-rose-600 dark:text-rose-400 shrink-0 tabular-nums">
                        {item.missCount} miss{item.missCount === 1 ? '' : 'es'}
                      </span>
                    </div>
                  )
                )}
              </div>
            )}
          </section>

          {/* Recent Practice Activity */}
          <section className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display font-semibold text-base sm:text-lg text-slate-900 dark:text-slate-100">
                Recent Practice Activity
              </h2>
              <span className="text-xs font-mono-num text-slate-400 tabular-nums">
                {stats.recentSessions.length} recent
              </span>
            </div>

            {stats.recentSessions.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-4 text-center">
                Complete your first Practice Studio session to track accuracy and history here.
              </p>
            ) : (
              <div className="divide-y divide-stone-200/70 dark:divide-slate-800">
                {stats.recentSessions.map((sess) => (
                  <div
                    key={sess.id}
                    className="py-3 first:pt-1 last:pb-1 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {PRACTICE_CATEGORY_LABELS[sess.category]}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        <span>{formatShortDate(sess.date)}</span>
                        <span>·</span>
                        <span>
                          {sess.correctCount}/{sess.questionCount} correct
                        </span>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {formatDurationSeconds(sess.durationSeconds)}
                        </span>
                      </div>
                    </div>

                    <div
                      className={`font-mono-num text-sm font-bold shrink-0 tabular-nums ${
                        sess.accuracy >= 80
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : sess.accuracy >= 50
                            ? 'text-blue-700 dark:text-blue-400'
                            : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {sess.accuracy}%
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
