import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Award,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  HelpCircle,
  Layers,
  ListFilter,
  Loader2,
  Play,
  RotateCcw,
  Search,
  Star,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import {
  SentenceDifficulty,
  SentencePracticeType,
  SentenceStructure,
  SentenceStructureCategory,
  SentenceStructureProgressStore,
  StructureLearningStatus,
} from '../types/sentenceStructures';
import {
  computeSentenceProgressOverview,
  getStructureProgress,
} from '../utils/sentenceProgress';
import {
  evaluateStructureExerciseSmart,
  ExerciseEvaluationResult,
} from '../utils/sentenceEvaluator';
import { isSpeechSynthesisSupported, speakEnglishText, stopSpeech } from '../utils/speech';

interface SentenceStructuresViewProps {
  categories: SentenceStructureCategory[];
  structures: SentenceStructure[];
  progressStore: SentenceStructureProgressStore;
  loading?: boolean;
  canManageContent?: boolean;
  onSelectStructureForTracking: (structureId: string) => void;
  onUpdateStatus: (structureId: string, status: StructureLearningStatus) => void;
  onToggleFavorite: (structureId: string) => void;
  onRecordPracticeAttempt: (structureId: string, isCorrect: boolean) => void;
  onNavigateAdminStructures?: () => void;
  onCopy: (text: string, label: string) => void;
}

type MobileStudyTab = 'learn' | 'examples' | 'mistakes' | 'practice';
type DesktopDetailTab = 'examples' | 'mistakes';

const DIFFICULTY_LABELS: Record<SentenceDifficulty, string> = {
  beginner: 'Beginner',
  intermediate: 'Intermediate',
  advanced: 'Advanced',
};

const PRACTICE_TYPE_LABELS: Record<SentencePracticeType, { en: string; bn: string }> = {
  'bn-to-en': { en: 'Bangla to English', bn: 'বাংলা থেকে ইংরেজি অনুবাদ' },
  'fill-blank': { en: 'Fill in the Blanks', bn: 'শূন্যস্থান পূরণ' },
  'sentence-completion': { en: 'Sentence Completion', bn: 'বাক্য সম্পূর্ণ করুন' },
  'make-your-own': { en: 'Make Your Own Sentence', bn: 'নিজের বাক্য তৈরি করুন' },
};

export const SentenceStructuresView: React.FC<SentenceStructuresViewProps> = ({
  categories,
  structures,
  progressStore,
  loading = false,
  canManageContent = false,
  onSelectStructureForTracking,
  onUpdateStatus,
  onToggleFavorite,
  onRecordPracticeAttempt,
  onNavigateAdminStructures,
  onCopy,
}) => {
  const sortedCategories = useMemo(
    () =>
      [...categories]
        .filter((c) => c.isPublished)
        .sort((a, b) => a.displayOrder - b.displayOrder),
    [categories]
  );

  const categoryMap = useMemo(() => {
    const map = new Map<string, SentenceStructureCategory>();
    for (const c of categories) {
      map.set(c.id, c);
    }
    return map;
  }, [categories]);

  const sortedStructures = useMemo(
    () =>
      [...structures]
        .filter((s) => s.isPublished)
        .sort((a, b) => a.structureNumber - b.structureNumber),
    [structures]
  );

  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [selectedDifficulty, setSelectedDifficulty] = useState<SentenceDifficulty | 'all'>('all');
  const [favoritesOnly, setFavoritesOnly] = useState(false);

  // Preserve learner's last viewed position on entry
  const [currentIndex, setCurrentIndex] = useState<number>(() => {
    const lastId = progressStore.lastViewedStructureId;
    if (!lastId) return 0;
    const idx = sortedStructures.findIndex((s) => s.id === lastId);
    return idx >= 0 ? idx : 0;
  });
  const [showCompletion, setShowCompletion] = useState(false);
  const [slideDirection, setSlideDirection] = useState<'next' | 'prev'>('next');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [indexDisplayLimit, setIndexDisplayLimit] = useState(60);

  // Mobile-first compact tabs & 1-at-a-time example slide
  const [mobileTab, setMobileTab] = useState<MobileStudyTab>('learn');
  const [desktopDetailTab, setDesktopDetailTab] = useState<DesktopDetailTab>('examples');
  const [exampleSlideIndex, setExampleSlideIndex] = useState(0);

  // Interactive Practice State (one question at a time)
  const [exerciseIndex, setExerciseIndex] = useState(0);
  const [userAnswer, setUserAnswer] = useState('');
  const [showHint, setShowHint] = useState(false);
  const [evaluatingAnswer, setEvaluatingAnswer] = useState(false);
  const [evaluation, setEvaluation] = useState<ExerciseEvaluationResult | null>(null);
  const [sessionFinished, setSessionFinished] = useState(false);
  const [sessionScore, setSessionScore] = useState({ answered: 0, correct: 0 });
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const evalAbortRef = useRef<AbortController | null>(null);
  const stageTopRef = useRef<HTMLDivElement | null>(null);
  const speechSupported = useMemo(() => isSpeechSynthesisSupported(), []);

  const overview = useMemo(
    () => computeSentenceProgressOverview(sortedStructures, sortedCategories, progressStore),
    [sortedStructures, sortedCategories, progressStore]
  );

  const filteredStructures = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    return sortedStructures.filter((s) => {
      if (selectedCategoryId !== 'all' && s.categoryId !== selectedCategoryId) return false;
      if (selectedDifficulty !== 'all' && s.difficulty !== selectedDifficulty) return false;
      const prog = getStructureProgress(progressStore, s.id);
      if (favoritesOnly && !prog.isFavorite) return false;

      if (q) {
        const inTitle = s.title.toLowerCase().includes(q);
        const inBangla = s.banglaMeaning.toLowerCase().includes(q);
        const inFormula = s.formula.toLowerCase().includes(q);
        const inExplanation = s.explanationBangla.toLowerCase().includes(q);
        const inExamples = s.examples.some(
          (ex) =>
            ex.english.toLowerCase().includes(q) || ex.bangla.toLowerCase().includes(q)
        );
        if (!inTitle && !inBangla && !inFormula && !inExplanation && !inExamples) {
          return false;
        }
      }
      return true;
    });
  }, [
    sortedStructures,
    selectedCategoryId,
    selectedDifficulty,
    favoritesOnly,
    deferredSearchQuery,
    progressStore,
  ]);

  const totalFiltered = filteredStructures.length;
  const safeIndex =
    totalFiltered > 0 ? Math.min(Math.max(currentIndex, 0), totalFiltered - 1) : 0;
  const activeStructure = totalFiltered > 0 ? filteredStructures[safeIndex] : null;
  const isFirstStructure = safeIndex === 0;
  const isLastStructure = totalFiltered > 0 && safeIndex === totalFiltered - 1;

  // Keep index valid if filters shrink list
  useEffect(() => {
    if (totalFiltered === 0) {
      setCurrentIndex(0);
      setShowCompletion(false);
    } else if (currentIndex >= totalFiltered) {
      setCurrentIndex(totalFiltered - 1);
    }
  }, [totalFiltered, currentIndex]);

  // Reset per-structure practice & example slide state when active structure changes
  useEffect(() => {
    evalAbortRef.current?.abort();
    setEvaluatingAnswer(false);
    setExampleSlideIndex(0);
    setExerciseIndex(0);
    setUserAnswer('');
    setShowHint(false);
    setEvaluation(null);
    setSessionFinished(false);
    setSessionScore({ answered: 0, correct: 0 });
  }, [activeStructure?.id]);

  useEffect(() => {
    return () => {
      evalAbortRef.current?.abort();
      stopSpeech();
    };
  }, []);

  const scrollToStage = () => {
    if (typeof window === 'undefined') return;
    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const behavior: ScrollBehavior = reduced ? 'auto' : 'smooth';
    const runScroll = () => {
      if (stageTopRef.current && typeof stageTopRef.current.scrollIntoView === 'function') {
        stageTopRef.current.scrollIntoView({ behavior, block: 'start' });
      } else {
        window.scrollTo({ top: 0, behavior });
      }
    };
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(runScroll);
    } else {
      runScroll();
    }
  };

  const trackStructureOpened = useCallback(
    (structureId: string) => {
      onSelectStructureForTracking(structureId);
      const current = getStructureProgress(progressStore, structureId);
      if (current.status === 'not-started') {
        onUpdateStatus(structureId, 'learning');
      }
    },
    [onSelectStructureForTracking, onUpdateStatus, progressStore]
  );

  const handlePreviousStructure = useCallback(() => {
    if (totalFiltered === 0) return;
    stopSpeech();
    if (showCompletion) {
      setSlideDirection('prev');
      setShowCompletion(false);
      setCurrentIndex(totalFiltered - 1);
      scrollToStage();
      return;
    }
    if (safeIndex <= 0) return;
    const prevIdx = safeIndex - 1;
    const prevItem = filteredStructures[prevIdx];
    setSlideDirection('prev');
    setCurrentIndex(prevIdx);
    if (prevItem) trackStructureOpened(prevItem.id);
    scrollToStage();
  }, [totalFiltered, showCompletion, safeIndex, filteredStructures, trackStructureOpened]);

  const handleNextStructure = useCallback(() => {
    if (totalFiltered === 0 || showCompletion) return;
    stopSpeech();
    setSlideDirection('next');
    if (safeIndex >= totalFiltered - 1) {
      setShowCompletion(true);
      scrollToStage();
      return;
    }
    const nextIdx = safeIndex + 1;
    const nextItem = filteredStructures[nextIdx];
    setCurrentIndex(nextIdx);
    if (nextItem) trackStructureOpened(nextItem.id);
    scrollToStage();
  }, [totalFiltered, showCompletion, safeIndex, filteredStructures, trackStructureOpened]);

  const handleJumpToStructure = (structureId: string, resetFiltersFirst = false) => {
    stopSpeech();
    if (resetFiltersFirst) {
      setSearchQuery('');
      setSelectedCategoryId('all');
      setSelectedDifficulty('all');
      setFavoritesOnly(false);
      const idx = sortedStructures.findIndex((s) => s.id === structureId);
      setCurrentIndex(idx >= 0 ? idx : 0);
    } else {
      const idx = filteredStructures.findIndex((s) => s.id === structureId);
      if (idx >= 0) {
        setCurrentIndex(idx);
      } else {
        setSearchQuery('');
        setSelectedCategoryId('all');
        setSelectedDifficulty('all');
        setFavoritesOnly(false);
        const fallbackIdx = sortedStructures.findIndex((s) => s.id === structureId);
        setCurrentIndex(fallbackIdx >= 0 ? fallbackIdx : 0);
      }
    }
    setSlideDirection('next');
    setShowCompletion(false);
    setDrawerOpen(false);
    trackStructureOpened(structureId);
    scrollToStage();
  };

  const handleSelectCategory = (categoryId: string) => {
    stopSpeech();
    setSelectedCategoryId(categoryId);
    setCurrentIndex(0);
    setShowCompletion(false);
    setSlideDirection('next');
    const firstInCat =
      categoryId === 'all'
        ? sortedStructures[0]
        : sortedStructures.find((s) => s.categoryId === categoryId);
    if (firstInCat) {
      trackStructureOpened(firstInCat.id);
    }
  };

  const handleRestartFilteredSet = () => {
    stopSpeech();
    setSlideDirection('prev');
    setCurrentIndex(0);
    setShowCompletion(false);
    setMobileTab('learn');
    if (filteredStructures[0]) {
      trackStructureOpened(filteredStructures[0].id);
    }
    scrollToStage();
  };

  const clearFilters = () => {
    stopSpeech();
    setSearchQuery('');
    setSelectedCategoryId('all');
    setSelectedDifficulty('all');
    setFavoritesOnly(false);
    setCurrentIndex(0);
    setShowCompletion(false);
  };

  // Desktop ArrowLeft / ArrowRight keyboard navigation
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }
      if (event.key === 'ArrowLeft') {
        if (!showCompletion && safeIndex === 0) return;
        event.preventDefault();
        handlePreviousStructure();
      } else if (event.key === 'ArrowRight') {
        if (showCompletion || totalFiltered === 0) return;
        event.preventDefault();
        handleNextStructure();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handlePreviousStructure, handleNextStructure, safeIndex, showCompletion, totalFiltered]);

  const handleCopyText = (text: string, label: string, id: string) => {
    onCopy(text, label);
    setCopiedId(id);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev));
    }, 1400);
  };

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    selectedCategoryId !== 'all' ||
    selectedDifficulty !== 'all' ||
    favoritesOnly;

  const activeCategoryObj =
    selectedCategoryId !== 'all' ? categoryMap.get(selectedCategoryId) : null;

  const progressCurrent = showCompletion
    ? totalFiltered
    : totalFiltered > 0
      ? safeIndex + 1
      : 0;
  const progressPercent =
    totalFiltered > 0 ? Math.round((progressCurrent / totalFiltered) * 100) : 0;

  // Shared interactive practice renderer (used in mobile "Practice" tab & desktop right studio)
  const renderInteractivePractice = (structure: SentenceStructure) => {
    const prog = getStructureProgress(progressStore, structure.id);
    const exercises = structure.exercises;
    const totalExercises = exercises.length;
    const safeExIndex =
      totalExercises > 0 ? Math.min(exerciseIndex, totalExercises - 1) : 0;
    const currentExercise = totalExercises > 0 ? exercises[safeExIndex] : null;

    const handleSubmitAnswer = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!currentExercise || evaluatingAnswer) return;
      evalAbortRef.current?.abort();
      const controller = new AbortController();
      evalAbortRef.current = controller;

      setEvaluatingAnswer(true);
      try {
        const result = await evaluateStructureExerciseSmart(
          structure,
          currentExercise,
          userAnswer,
          { signal: controller.signal }
        );
        if (controller.signal.aborted) return;
        setEvaluation(result);
        onRecordPracticeAttempt(structure.id, result.isCorrect);
        setSessionScore((prev) => ({
          answered: prev.answered + 1,
          correct: prev.correct + (result.isCorrect ? 1 : 0),
        }));
      } finally {
        if (!controller.signal.aborted) {
          setEvaluatingAnswer(false);
        }
      }
    };

    const handleTryAgain = () => {
      evalAbortRef.current?.abort();
      setEvaluatingAnswer(false);
      setUserAnswer('');
      setEvaluation(null);
      setShowHint(false);
    };

    const handleNextQuestion = () => {
      evalAbortRef.current?.abort();
      setEvaluatingAnswer(false);
      setUserAnswer('');
      setEvaluation(null);
      setShowHint(false);
      if (safeExIndex + 1 >= totalExercises) {
        setSessionFinished(true);
      } else {
        setExerciseIndex(safeExIndex + 1);
      }
    };

    const handleRestartPractice = () => {
      evalAbortRef.current?.abort();
      setEvaluatingAnswer(false);
      setExerciseIndex(0);
      setUserAnswer('');
      setEvaluation(null);
      setShowHint(false);
      setSessionFinished(false);
      setSessionScore({ answered: 0, correct: 0 });
    };

    return (
      <section
        aria-label="Interactive Sentence Practice"
        className="rounded-2xl bg-gradient-to-b from-white to-[#F7F9FC] dark:from-[#111827] dark:to-[#0F172A] border border-blue-200/80 dark:border-slate-800 p-4 sm:p-6 space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.09em] text-blue-700 dark:text-blue-400">
              Smart Practice
            </div>
            <h3 className="font-display font-bold text-base sm:text-lg text-slate-900 dark:text-slate-100">
              Practice One Question at a Time
            </h3>
          </div>
          {totalExercises > 0 && !sessionFinished && (
            <span className="font-mono-num text-xs font-semibold text-slate-600 dark:text-slate-300 shrink-0">
              Q {safeExIndex + 1}/{totalExercises}
            </span>
          )}
        </div>

        {totalExercises === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            No interactive exercises added for this structure yet.
          </p>
        ) : sessionFinished ? (
          <div className="rounded-xl bg-white dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 p-5 text-center space-y-3.5">
            <div className="mx-auto w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h4 className="font-display font-bold text-lg text-slate-900 dark:text-slate-100">
                Practice Complete
              </h4>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Score:{' '}
                <span className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">
                  {sessionScore.correct} / {sessionScore.answered}
                </span>
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={handleRestartPractice}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[44px] rounded-xl text-xs sm:text-sm font-medium border border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-[#F7F7F4] dark:hover:bg-slate-800"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Practice Again</span>
              </button>

              {prog.status !== 'completed' && (
                <button
                  type="button"
                  onClick={() => onUpdateStatus(structure.id, 'completed')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl text-xs sm:text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-700"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Mark Completed</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleNextStructure}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl text-xs sm:text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800"
              >
                <span>{isLastStructure ? 'Finish Set' : 'Next Structure'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        ) : currentExercise ? (
          <div className="space-y-3">
            <div className="h-1.5 w-full rounded-full bg-[#E5E7EB] dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-blue-700 dark:bg-blue-500 transition-all duration-200"
                style={{
                  width: `${Math.round(((safeExIndex + 1) / totalExercises) * 100)}%`,
                }}
              />
            </div>

            <div className="rounded-xl bg-white dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-blue-700 dark:text-blue-400">
                  {PRACTICE_TYPE_LABELS[currentExercise.practiceType].en}
                </span>
                {currentExercise.hintBangla && !evaluation && (
                  <button
                    type="button"
                    onClick={() => setShowHint((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-blue-700 dark:hover:text-blue-400 min-h-[32px]"
                  >
                    <HelpCircle className="w-3.5 h-3.5" />
                    <span>{showHint ? 'Hide Hint' : 'Hint'}</span>
                  </button>
                )}
              </div>

              <div className="space-y-1">
                {currentExercise.promptEnglish && (
                  <p className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 leading-relaxed">
                    {currentExercise.promptEnglish}
                  </p>
                )}
                {currentExercise.promptBangla && (
                  <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                    {currentExercise.promptBangla}
                  </p>
                )}
              </div>

              {showHint && !evaluation && currentExercise.hintBangla && (
                <p className="text-xs text-blue-800 dark:text-blue-300 bg-blue-50/80 dark:bg-blue-950/40 border border-blue-200/80 dark:border-blue-800/70 rounded-lg px-3 py-2">
                  ইঙ্গিত: {currentExercise.hintBangla}
                </p>
              )}

              <form onSubmit={handleSubmitAnswer} className="space-y-3">
                <label htmlFor={`practice-input-${structure.id}`} className="sr-only">
                  Your English answer
                </label>
                <input
                  id={`practice-input-${structure.id}`}
                  type="text"
                  enterKeyHint="done"
                  autoComplete="off"
                  autoCapitalize="sentences"
                  value={userAnswer}
                  disabled={Boolean(evaluation) || evaluatingAnswer}
                  onChange={(e) => setUserAnswer(e.target.value)}
                  placeholder="Write your English sentence..."
                  className="w-full px-3.5 py-3 min-h-[46px] rounded-xl bg-[#F7F7F4] dark:bg-[#111827] border border-stone-200/90 dark:border-slate-700 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700 disabled:opacity-75"
                />

                {!evaluation ? (
                  <button
                    type="submit"
                    disabled={!userAnswer.trim() || evaluatingAnswer}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[46px] rounded-xl text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-45 transition-colors"
                  >
                    {evaluatingAnswer ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Checking Answer...</span>
                      </>
                    ) : (
                      <span>Check Answer</span>
                    )}
                  </button>
                ) : (
                  <div className="space-y-3">
                    <div
                      role="status"
                      aria-live="polite"
                      className={`rounded-xl border p-3.5 space-y-1.5 ${
                        evaluation.isCorrect
                          ? 'bg-emerald-50/90 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/80 text-emerald-900 dark:text-emerald-200'
                          : 'bg-amber-50/90 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/80 text-amber-900 dark:text-amber-200'
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        {evaluation.isCorrect ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                        ) : (
                          <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                        )}
                        <div className="space-y-1 text-xs sm:text-sm">
                          <p className="font-semibold">{evaluation.feedbackBangla}</p>
                          {evaluation.correctAnswer && (
                            <p className="text-slate-800 dark:text-slate-100">
                              <span className="font-semibold">Model Answer: </span>
                              {evaluation.correctAnswer}
                            </p>
                          )}
                          {evaluation.explanationBangla && (
                            <p className="opacity-90 leading-relaxed">
                              {evaluation.explanationBangla}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={handleTryAgain}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] rounded-xl text-xs sm:text-sm font-medium border border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-[#F7F7F4] dark:hover:bg-slate-800"
                      >
                        <RotateCcw className="w-4 h-4" />
                        <span>Try Again</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleNextQuestion}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] rounded-xl text-xs sm:text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800"
                      >
                        <span>
                          {safeExIndex + 1 >= totalExercises ? 'Finish' : 'Next Question'}
                        </span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )}
              </form>
            </div>
          </div>
        ) : null}
      </section>
    );
  };

  return (
    <div className="max-w-6xl mx-auto space-y-4 lg:space-y-5">
      {/* Compact Mobile-First Header + Progress Strip */}
      <header className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="font-display font-bold text-xl sm:text-2xl lg:text-3xl tracking-tight text-slate-900 dark:text-slate-100 truncate">
              Sentence Structures
            </h1>
            <p className="hidden sm:block text-xs sm:text-sm text-slate-600 dark:text-slate-400">
              {activeCategoryObj
                ? `${activeCategoryObj.name}${activeCategoryObj.banglaName ? ` · ${activeCategoryObj.banglaName}` : ''}`
                : 'Step-by-step English sentence patterns with Bangla explanations & smart practice.'}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {canManageContent && onNavigateAdminStructures && (
              <button
                type="button"
                onClick={onNavigateAdminStructures}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl text-xs font-semibold bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-[#F7F7F4] dark:hover:bg-slate-800"
              >
                <Layers className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
                <span className="hidden sm:inline">Manage</span>
              </button>
            )}

            {overview.continueStructure && (
              <button
                type="button"
                onClick={() => handleJumpToStructure(overview.continueStructure!.id, true)}
                className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl text-xs font-semibold bg-blue-700 text-white hover:bg-blue-800"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Continue Learning</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open categories and structure index"
              className="lg:hidden inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] rounded-xl text-xs font-semibold bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-700 text-slate-800 dark:text-slate-100 shadow-2xs"
            >
              <ListFilter className="w-4 h-4 text-blue-700 dark:text-blue-400" />
              <span>Categories{hasActiveFilters ? ' · Filtered' : ''}</span>
            </button>
          </div>
        </div>

        {/* Always-Visible Compact Progress Bar (Mobile + Desktop) */}
        <div className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 px-3.5 py-2.5 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-mono-num font-semibold text-slate-900 dark:text-slate-100">
              <span>
                {totalFiltered > 0
                  ? `Structure ${progressCurrent} of ${totalFiltered}`
                  : '0 structures'}
              </span>
              {activeCategoryObj && (
                <span className="font-sans font-medium text-blue-700 dark:text-blue-400 truncate max-w-[160px] sm:max-w-xs">
                  · {activeCategoryObj.name}
                </span>
              )}
            </div>

            <div className="flex items-center gap-3 text-slate-500 dark:text-slate-400 font-mono-num">
              <span>
                Done <strong className="text-emerald-700 dark:text-emerald-400">{overview.completedCount}/{overview.totalStructures}</strong>
              </span>
              {overview.totalAttempts > 0 && (
                <span className="hidden xs:inline sm:inline">
                  Accuracy <strong className="text-slate-800 dark:text-slate-200">{overview.accuracyPercent}%</strong>
                </span>
              )}
            </div>
          </div>

          <div className="h-1.5 w-full rounded-full bg-[#EAE9E2] dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-blue-700 dark:bg-blue-500 transition-all duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>

        {/* Desktop Filter Bar (Compact, 1 row; hidden on mobile in favor of Drawer so pattern appears immediately!) */}
        <div className="hidden lg:grid lg:grid-cols-12 gap-2.5 rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-3">
          <div className="col-span-4 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentIndex(0);
                setShowCompletion(false);
              }}
              placeholder="Search pattern or Bangla..."
              aria-label="Search sentence structures"
              className="w-full pl-9 pr-3 py-2 min-h-[44px] sm:min-h-[40px] rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>

          <div className="col-span-4">
            <select
              value={selectedCategoryId}
              onChange={(e) => handleSelectCategory(e.target.value)}
              aria-label="Filter by category"
              className="w-full px-3 py-2 min-h-[44px] sm:min-h-[40px] rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700"
            >
              <option value="all">All Categories ({sortedCategories.length})</option>
              {sortedCategories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>

          <div className="col-span-4 flex items-center justify-end gap-1.5">
            {(['all', 'beginner', 'intermediate', 'advanced'] as const).map((diff) => (
              <button
                key={diff}
                type="button"
                onClick={() => {
                  setSelectedDifficulty(diff);
                  setCurrentIndex(0);
                  setShowCompletion(false);
                }}
                className={`px-2.5 py-1.5 min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                  selectedDifficulty === diff
                    ? 'bg-blue-700 text-white'
                    : 'bg-[#F1F0EB] dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-stone-200 dark:hover:bg-slate-700'
                }`}
              >
                {diff === 'all' ? 'All' : DIFFICULTY_LABELS[diff]}
              </button>
            ))}

            <button
              type="button"
              onClick={() => {
                setFavoritesOnly((prev) => !prev);
                setCurrentIndex(0);
                setShowCompletion(false);
              }}
              aria-pressed={favoritesOnly}
              aria-label="Filter favorites"
              className={`inline-flex items-center justify-center w-10 h-10 rounded-lg border transition-colors ${
                favoritesOnly
                  ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-600'
                  : 'bg-[#F7F7F4] dark:bg-[#0B1120] border-stone-200/90 dark:border-slate-800 text-slate-500 hover:text-amber-500'
              }`}
            >
              <Star className={`w-4 h-4 ${favoritesOnly ? 'fill-current' : ''}`} />
            </button>
          </div>
        </div>
      </header>

      {/* ACTIVE LEARNING STAGE */}
      <div ref={stageTopRef} className="scroll-mt-16 lg:scroll-mt-6">
        {loading && sortedStructures.length === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-10 text-center text-sm text-slate-500">
            Loading Sentence Structures...
          </div>
        ) : totalFiltered === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-8 text-center space-y-3">
            <BookOpen className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
            <h2 className="font-display font-semibold text-lg text-slate-900 dark:text-slate-100">
              No matching sentence structures
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Try adjusting your search query, category, or difficulty filter.
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="px-4 py-2.5 min-h-[44px] rounded-xl text-xs font-semibold bg-blue-700 text-white hover:bg-blue-800"
              >
                Show All Structures
              </button>
            )}
          </div>
        ) : showCompletion ? (
          /* COMPLETION SCREEN */
          <section
            aria-label="Category Completion Summary"
            className={`rounded-2xl bg-gradient-to-b from-white to-[#FAFAF7] dark:from-[#111827] dark:to-[#0F172A] border border-stone-200/90 dark:border-slate-800 shadow-[0_14px_34px_-16px_rgba(15,23,42,0.1)] p-6 sm:p-10 text-center space-y-5 ${
              slideDirection === 'next' ? 'sv-card-enter-next' : 'sv-card-enter-prev'
            }`}
          >
            <div className="mx-auto w-14 h-14 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
              <Award className="w-7 h-7" />
            </div>

            <div className="space-y-2 max-w-lg mx-auto">
              <p className="text-xs font-semibold uppercase tracking-[0.12em] text-emerald-700 dark:text-emerald-400">
                Set Complete
              </p>
              <h2 className="font-display font-bold text-xl sm:text-3xl text-slate-900 dark:text-slate-100">
                {activeCategoryObj
                  ? `Finished all ${totalFiltered} structures in "${activeCategoryObj.name}"!`
                  : `Finished reviewing all ${totalFiltered} sentence structures!`}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Reviewing patterns regularly builds automatic spoken English fluency.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 pt-1">
              <button
                type="button"
                onClick={handleRestartFilteredSet}
                className="inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[46px] rounded-xl text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800"
              >
                <RotateCcw className="w-4 h-4" />
                <span>
                  {activeCategoryObj
                    ? 'Review Completed Category'
                    : 'Review All From Start'}
                </span>
              </button>

              <button
                type="button"
                onClick={handlePreviousStructure}
                className="inline-flex items-center justify-center gap-2 px-4 py-3 min-h-[46px] rounded-xl text-sm font-medium border border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-[#F7F7F4] dark:hover:bg-slate-800"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Back to Last Structure</span>
              </button>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="inline-flex items-center justify-center gap-2 px-4 py-3 min-h-[46px] rounded-xl text-sm font-medium border border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-[#F7F7F4] dark:hover:bg-slate-800"
                >
                  <span>Explore All Categories</span>
                </button>
              )}
            </div>
          </section>
        ) : activeStructure ? (
          (() => {
            const prog = getStructureProgress(progressStore, activeStructure.id);
            const cat = categoryMap.get(activeStructure.categoryId);
            const examples = activeStructure.examples;
            const totalExamples = examples.length;
            const safeExSlide =
              totalExamples > 0 ? Math.min(exampleSlideIndex, totalExamples - 1) : 0;
            const activeExample = totalExamples > 0 ? examples[safeExSlide] : null;
            const accuracy =
              prog.attempts > 0
                ? Math.round((prog.correctCount / prog.attempts) * 100)
                : null;

            return (
              <div
                key={activeStructure.id}
                className={`space-y-4 lg:space-y-0 lg:grid lg:grid-cols-12 lg:gap-6 lg:items-start ${
                  slideDirection === 'next' ? 'sv-card-enter-next' : 'sv-card-enter-prev'
                }`}
              >
                {/* LEFT COLUMN (Desktop 7 cols) / PRIMARY SLIDE CARD (Mobile full width) */}
                <div className="lg:col-span-7 space-y-4">
                  <article className="rounded-2xl bg-gradient-to-b from-white to-[#FAFAF7] dark:from-[#111827] dark:to-[#0F172A] border border-stone-200/90 dark:border-slate-800 shadow-[0_14px_34px_-16px_rgba(15,23,42,0.1)] p-4 sm:p-6 space-y-4">
                    {/* Prominent Pattern Header + One-Tap Favorite & Completed */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                          <span className="font-mono-num font-semibold text-blue-700 dark:text-blue-400">
                            #{String(activeStructure.structureNumber).padStart(2, '0')}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{cat?.name || 'Pattern'}</span>
                          <span aria-hidden="true">·</span>
                          <span>{DIFFICULTY_LABELS[activeStructure.difficulty]}</span>
                          {accuracy !== null && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-num text-emerald-700 dark:text-emerald-400 font-semibold">
                                {accuracy}%
                              </span>
                            </>
                          )}
                        </div>

                        <h2 className="font-display font-bold text-2xl sm:text-3xl tracking-tight text-slate-900 dark:text-slate-50 break-words">
                          {activeStructure.title}
                        </h2>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onToggleFavorite(activeStructure.id)}
                          aria-label={prog.isFavorite ? 'Remove favorite' : 'Save favorite'}
                          className={`inline-flex items-center justify-center w-11 h-11 rounded-xl border transition-colors ${
                            prog.isFavorite
                              ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-600'
                              : 'bg-white dark:bg-[#0B1120] border-stone-200/90 dark:border-slate-700 text-slate-500 hover:text-amber-500'
                          }`}
                        >
                          <Star className={`w-4 h-4 ${prog.isFavorite ? 'fill-current' : ''}`} />
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            onUpdateStatus(
                              activeStructure.id,
                              prog.status === 'completed' ? 'learning' : 'completed'
                            )
                          }
                          aria-label={
                            prog.status === 'completed'
                              ? 'Completed'
                              : 'Mark as completed'
                          }
                          className={`inline-flex items-center justify-center gap-1.5 px-3 min-h-[44px] rounded-xl text-xs font-semibold transition-colors ${
                            prog.status === 'completed'
                              ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                              : 'bg-blue-700 text-white hover:bg-blue-800'
                          }`}
                        >
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span className="hidden sm:inline">
                            {prog.status === 'completed' ? 'Completed' : 'Complete'}
                          </span>
                        </button>
                      </div>
                    </div>

                    {/* Separated Bangla Meaning Section */}
                    <div className="rounded-xl bg-blue-50/60 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-900/60 px-3.5 py-2.5">
                      <div className="text-[11px] font-semibold uppercase tracking-[0.09em] text-blue-700 dark:text-blue-400">
                        Bangla Meaning (অর্থ)
                      </div>
                      <p className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100 mt-0.5 leading-relaxed">
                        {activeStructure.banglaMeaning}
                      </p>
                    </div>

                    {/* Mobile Compact Segmented Tabs (Prevents tall mobile scroll!) */}
                    <div
                      role="tablist"
                      aria-label="Study sections"
                      className="lg:hidden grid grid-cols-4 gap-1 p-1 rounded-xl bg-[#EAE9E2] dark:bg-slate-800/80"
                    >
                      {(
                        [
                          { id: 'learn', label: 'Learn' },
                          { id: 'examples', label: `Examples (${examples.length})` },
                          { id: 'mistakes', label: `Mistakes` },
                          { id: 'practice', label: 'Practice' },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          aria-selected={mobileTab === tab.id}
                          onClick={() => setMobileTab(tab.id)}
                          className={`px-2 py-2 min-h-[40px] rounded-lg text-xs font-semibold transition-colors truncate ${
                            mobileTab === tab.id
                              ? 'bg-white dark:bg-[#111827] text-blue-700 dark:text-blue-400 shadow-xs'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    {/* SECTION A: LEARN (Always visible on Desktop; "Learn" tab on Mobile) */}
                    <div className={`${mobileTab === 'learn' ? 'block' : 'hidden'} lg:block space-y-3.5`}>
                      <div className="rounded-xl bg-[#F4F5F8] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 px-3.5 py-3">
                        <div className="text-[11px] font-semibold uppercase tracking-[0.09em] text-slate-500 dark:text-slate-400 mb-1">
                          Formula (গঠন সূত্র)
                        </div>
                        <p className="font-mono text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 break-words">
                          {activeStructure.formula}
                        </p>
                      </div>

                      <div className="space-y-1">
                        <div className="text-[11px] font-semibold uppercase tracking-[0.09em] text-slate-500 dark:text-slate-400">
                          Bangla Explanation (সহজ ব্যাখ্যা)
                        </div>
                        <p className="text-sm sm:text-base text-slate-700 dark:text-slate-200 leading-relaxed">
                          {activeStructure.explanationBangla || '—'}
                        </p>
                      </div>

                      {activeStructure.usageNote && (
                        <div className="pt-2.5 border-t border-stone-200/75 dark:border-slate-800 space-y-1">
                          <div className="text-[11px] font-semibold uppercase tracking-[0.09em] text-slate-500 dark:text-slate-400">
                            Usage Rules (ব্যবহারের নিয়ম)
                          </div>
                          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                            {activeStructure.usageNote}
                          </p>
                        </div>
                      )}
                    </div>

                    {/* MOBILE EXAMPLES TAB: One-Example-at-a-Time Carousel (zero vertical clutter) */}
                    {mobileTab === 'examples' && (
                      <div className="lg:hidden space-y-3">
                        {activeExample ? (
                          <div className="rounded-xl bg-[#FAFAF7] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 p-4 space-y-3">
                            <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                              <span className="font-mono-num font-semibold text-blue-700 dark:text-blue-400">
                                Example {safeExSlide + 1} of {totalExamples}
                              </span>
                              <div className="flex items-center gap-1">
                                {speechSupported && (
                                  <button
                                    type="button"
                                    onClick={() => speakEnglishText(activeExample.english, 'en-US')}
                                    aria-label="Listen to example"
                                    className="inline-flex items-center justify-center w-10 h-10 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-stone-200/70 dark:hover:bg-slate-800"
                                  >
                                    <Volume2 className="w-4 h-4" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleCopyText(
                                      `${activeExample.english}\n${activeExample.bangla}`,
                                      'Example',
                                      activeExample.id || `m_ex_${safeExSlide}`
                                    )
                                  }
                                  aria-label="Copy example"
                                  className="inline-flex items-center justify-center w-10 h-10 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-stone-200/70 dark:hover:bg-slate-800"
                                >
                                  {copiedId === (activeExample.id || `m_ex_${safeExSlide}`) ? (
                                    <Check className="w-4 h-4 text-emerald-600" />
                                  ) : (
                                    <Copy className="w-4 h-4" />
                                  )}
                                </button>
                              </div>
                            </div>

                            <p className="text-base font-semibold text-slate-900 dark:text-slate-100 leading-relaxed">
                              {activeExample.english}
                            </p>
                            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                              {activeExample.bangla}
                            </p>

                            <div className="flex items-center justify-between gap-2 pt-2 border-t border-stone-200/70 dark:border-slate-800">
                              <button
                                type="button"
                                disabled={safeExSlide === 0}
                                onClick={() => setExampleSlideIndex((i) => Math.max(0, i - 1))}
                                className="inline-flex items-center gap-1 px-3 py-2 min-h-[44px] rounded-lg text-xs font-semibold border border-stone-200/90 dark:border-slate-700 disabled:opacity-35 shrink-0"
                              >
                                <ChevronLeft className="w-3.5 h-3.5" />
                                <span>Prev</span>
                              </button>

                              <div className="flex flex-wrap items-center justify-center gap-1">
                                {examples.map((_, idx) => (
                                  <button
                                    key={idx}
                                    type="button"
                                    onClick={() => setExampleSlideIndex(idx)}
                                    aria-label={`Example ${idx + 1}`}
                                    className={`min-w-[32px] min-h-[36px] px-1.5 rounded-md text-xs font-mono-num font-semibold transition-colors ${
                                      idx === safeExSlide
                                        ? 'bg-blue-700 text-white'
                                        : 'bg-stone-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                                    }`}
                                  >
                                    {idx + 1}
                                  </button>
                                ))}
                              </div>

                              <button
                                type="button"
                                disabled={safeExSlide >= totalExamples - 1}
                                onClick={() =>
                                  setExampleSlideIndex((i) =>
                                    Math.min(totalExamples - 1, i + 1)
                                  )
                                }
                                className="inline-flex items-center gap-1 px-3 py-2 min-h-[44px] rounded-lg text-xs font-semibold border border-stone-200/90 dark:border-slate-700 disabled:opacity-35 shrink-0"
                              >
                                <span>Next</span>
                                <ChevronRight className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ) : (
                          <p className="text-sm text-slate-500">No examples available.</p>
                        )}
                      </div>
                    )}

                    {/* MOBILE MISTAKES TAB */}
                    {mobileTab === 'mistakes' && (
                      <div className="lg:hidden space-y-2.5">
                        {activeStructure.commonMistakes.length === 0 ? (
                          <p className="text-sm text-slate-500">No mistake notes available.</p>
                        ) : (
                          activeStructure.commonMistakes.map((mistake, idx) => (
                            <div
                              key={mistake.id || idx}
                              className="rounded-xl bg-[#FAFAF7] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 p-3.5 space-y-2"
                            >
                              <div className="flex items-start gap-2 text-xs sm:text-sm text-rose-700 dark:text-rose-400">
                                <XCircle className="w-4 h-4 mt-0.5 shrink-0" />
                                <span className="line-through">{mistake.incorrect}</span>
                              </div>
                              <div className="flex items-start gap-2 text-xs sm:text-sm text-emerald-700 dark:text-emerald-400 font-semibold">
                                <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
                                <span>{mistake.correct}</span>
                              </div>
                              {mistake.explanationBangla && (
                                <p className="text-xs text-slate-600 dark:text-slate-300 pt-1.5 border-t border-stone-200/70 dark:border-slate-800 leading-relaxed">
                                  {mistake.explanationBangla}
                                </p>
                              )}
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </article>

                  {/* MOBILE PRACTICE TAB (outside main border box for generous input ergonomics) */}
                  {mobileTab === 'practice' && (
                    <div className="lg:hidden">
                      {renderInteractivePractice(activeStructure)}
                    </div>
                  )}

                  {/* DESKTOP EXAMPLES & COMMON MISTAKES CARD */}
                  <section className="hidden lg:block rounded-2xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-6 space-y-4">
                    <div className="flex items-center justify-between gap-3 border-b border-stone-200/80 dark:border-slate-800 pb-3">
                      <div className="flex items-center gap-1 p-1 rounded-xl bg-[#EAE9E2] dark:bg-slate-800/80">
                        <button
                          type="button"
                          onClick={() => setDesktopDetailTab('examples')}
                          className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                            desktopDetailTab === 'examples'
                              ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-xs'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          Practical Examples ({examples.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setDesktopDetailTab('mistakes')}
                          className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                            desktopDetailTab === 'mistakes'
                              ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-xs'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          Common Mistakes ({activeStructure.commonMistakes.length})
                        </button>
                      </div>
                    </div>

                    {desktopDetailTab === 'examples' ? (
                      <div className="divide-y divide-stone-200/80 dark:divide-slate-800">
                        {examples.map((ex, idx) => (
                          <div
                            key={ex.id || idx}
                            className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-3"
                          >
                            <div className="flex items-start gap-2.5 min-w-0 flex-1">
                              <span className="font-mono-num text-xs font-semibold text-blue-700 dark:text-blue-400 pt-1 shrink-0 w-5">
                                {idx + 1}.
                              </span>
                              <div className="space-y-0.5 min-w-0">
                                <p className="text-sm sm:text-base font-medium text-slate-900 dark:text-slate-100 leading-relaxed">
                                  {ex.english}
                                </p>
                                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                                  {ex.bangla}
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              {speechSupported && (
                                <button
                                  type="button"
                                  onClick={() => speakEnglishText(ex.english, 'en-US')}
                                  aria-label={`Listen to example ${idx + 1}`}
                                  className="inline-flex items-center justify-center w-11 h-11 sm:w-9 sm:h-9 rounded-lg text-slate-500 hover:text-blue-700 hover:bg-stone-100 dark:text-slate-400 dark:hover:text-blue-300 dark:hover:bg-slate-800"
                                >
                                  <Volume2 className="w-4 h-4" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  handleCopyText(
                                    `${ex.english}\n${ex.bangla}`,
                                    'Example',
                                    ex.id || `d_ex_${idx}`
                                  )
                                }
                                aria-label={`Copy example ${idx + 1}`}
                                className="inline-flex items-center justify-center w-11 h-11 sm:w-9 sm:h-9 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-stone-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800"
                              >
                                {copiedId === (ex.id || `d_ex_${idx}`) ? (
                                  <Check className="w-4 h-4 text-emerald-600" />
                                ) : (
                                  <Copy className="w-4 h-4" />
                                )}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {activeStructure.commonMistakes.map((mistake, idx) => (
                          <div
                            key={mistake.id || idx}
                            className="rounded-xl bg-[#FAFAF7] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 p-3.5 space-y-2"
                          >
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-sm">
                              <div className="flex items-start gap-2 text-rose-700 dark:text-rose-400">
                                <XCircle className="w-4 h-4 mt-0.5 shrink-0" />
                                <span className="line-through">{mistake.incorrect}</span>
                              </div>
                              <div className="flex items-start gap-2 text-emerald-700 dark:text-emerald-400 font-semibold">
                                <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
                                <span>{mistake.correct}</span>
                              </div>
                            </div>
                            {mistake.explanationBangla && (
                              <p className="text-xs text-slate-600 dark:text-slate-300 pt-1.5 border-t border-stone-200/70 dark:border-slate-800 leading-relaxed">
                                {mistake.explanationBangla}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  {/* Large Touch-Friendly Previous / Next Slide Navigation */}
                  <nav
                    aria-label="Slide structure navigation"
                    className="rounded-2xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-3 sm:p-4 flex items-center justify-between gap-3"
                  >
                    <button
                      type="button"
                      disabled={isFirstStructure}
                      onClick={handlePreviousStructure}
                      className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-4 py-3 min-h-[48px] rounded-xl text-sm font-semibold border border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-[#F7F7F4] dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none transition-colors"
                    >
                      <ChevronLeft className="w-4 h-4" />
                      <span>Previous</span>
                    </button>

                    <div className="hidden sm:block text-center">
                      <div className="font-mono-num text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {safeIndex + 1} / {totalFiltered}
                      </div>
                      <div className="text-[11px] text-slate-400 dark:text-slate-500">
                        ← / → keys
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleNextStructure}
                      className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[48px] rounded-xl text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 transition-colors"
                    >
                      <span>{isLastStructure ? 'Finish Set' : 'Next'}</span>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </nav>
                </div>

                {/* DESKTOP RIGHT STUDIO (5 cols): Sticky Interactive Practice + Quick Index */}
                <aside className="hidden lg:block lg:col-span-5 lg:sticky lg:top-6 space-y-4">
                  {renderInteractivePractice(activeStructure)}

                  {/* Desktop Quick Index */}
                  <section
                    aria-label="Structure quick index"
                    className="rounded-2xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-display font-semibold text-slate-900 dark:text-slate-100">
                        Jump to Structure ({filteredStructures.length})
                      </span>
                      {hasActiveFilters && (
                        <button
                          type="button"
                          onClick={clearFilters}
                          className="font-semibold text-blue-700 dark:text-blue-400 hover:underline"
                        >
                          Reset
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5 max-h-44 overflow-y-auto pr-1">
                      {filteredStructures.slice(0, indexDisplayLimit).map((s, idx) => {
                        const isCurrent = idx === safeIndex;
                        const sProg = getStructureProgress(progressStore, s.id);
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => handleJumpToStructure(s.id)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                              isCurrent
                                ? 'bg-blue-700 text-white border-blue-700'
                                : sProg.status === 'completed'
                                  ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                                  : 'bg-[#FAFAF7] dark:bg-[#0B1120] border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-blue-500/50'
                            }`}
                          >
                            <span className="font-mono-num opacity-80">#{s.structureNumber}</span>
                            <span className="truncate max-w-[140px]">{s.title}</span>
                          </button>
                        );
                      })}
                    </div>
                    {filteredStructures.length > indexDisplayLimit && (
                      <button
                        type="button"
                        onClick={() => setIndexDisplayLimit((n) => n + 60)}
                        className="w-full py-2 min-h-[36px] rounded-lg text-xs font-semibold border border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-[#F7F7F4] dark:hover:bg-slate-800 transition-colors"
                      >
                        Show more ({filteredStructures.length - indexDisplayLimit} remaining)
                      </button>
                    )}
                  </section>
                </aside>
              </div>
            );
          })()
        ) : null}
      </div>

      {/* MOBILE CATEGORY, FILTER & INDEX SLIDE-OVER DRAWER */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label="Categories and Structure Index"
        >
          <div className="w-full max-w-md bg-white dark:bg-[#111827] h-full overflow-y-auto p-5 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-stone-200/80 dark:border-slate-800">
              <div>
                <h2 className="font-display font-bold text-lg text-slate-900 dark:text-slate-100">
                  Categories &amp; Index
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Filter or jump directly to any sentence structure.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close drawer"
                className="inline-flex items-center justify-center w-10 h-10 rounded-xl border border-stone-200/90 dark:border-slate-700 text-slate-600 dark:text-slate-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {overview.continueStructure && (
              <button
                type="button"
                onClick={() => handleJumpToStructure(overview.continueStructure!.id, true)}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 min-h-[44px] rounded-xl text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800"
              >
                <Play className="w-4 h-4" />
                <span>Continue: {overview.continueStructure.title}</span>
              </button>
            )}

            {/* Search & Filters inside Drawer */}
            <div className="space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setCurrentIndex(0);
                    setShowCompletion(false);
                  }}
                  placeholder="Search pattern or Bangla meaning..."
                  className="w-full pl-9 pr-3 py-2.5 min-h-[44px] rounded-xl bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex flex-wrap gap-1.5">
                {(['all', 'beginner', 'intermediate', 'advanced'] as const).map((diff) => (
                  <button
                    key={diff}
                    type="button"
                    onClick={() => {
                      setSelectedDifficulty(diff);
                      setCurrentIndex(0);
                      setShowCompletion(false);
                    }}
                    className={`px-3 py-2 min-h-[44px] sm:min-h-[38px] rounded-lg text-xs font-semibold ${
                      selectedDifficulty === diff
                        ? 'bg-blue-700 text-white'
                        : 'bg-[#F1F0EB] dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {diff === 'all' ? 'All Levels' : DIFFICULTY_LABELS[diff]}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setFavoritesOnly((prev) => !prev);
                    setCurrentIndex(0);
                    setShowCompletion(false);
                  }}
                  className={`inline-flex items-center gap-1 px-3 py-2 min-h-[44px] sm:min-h-[38px] rounded-lg text-xs font-semibold border ${
                    favoritesOnly
                      ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                      : 'border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <Star className={`w-3.5 h-3.5 ${favoritesOnly ? 'fill-current' : ''}`} />
                  <span>Favorites</span>
                </button>
              </div>
            </div>

            {/* Categories List */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                <span>Categories ({sortedCategories.length})</span>
                {selectedCategoryId !== 'all' && (
                  <button
                    type="button"
                    onClick={() => {
                      handleSelectCategory('all');
                      setDrawerOpen(false);
                    }}
                    className="text-blue-700 dark:text-blue-400"
                  >
                    Show All
                  </button>
                )}
              </div>
              <div className="space-y-2">
                {overview.categoryBreakdown.map(
                  ({ category, total, completed, progressPercent: catPct }) => {
                    const isSelected = selectedCategoryId === category.id;
                    return (
                      <button
                        key={category.id}
                        type="button"
                        onClick={() => {
                          handleSelectCategory(category.id);
                          setDrawerOpen(false);
                        }}
                        className={`w-full text-left rounded-xl border p-3 space-y-1.5 ${
                          isSelected
                            ? 'bg-blue-50/70 dark:bg-blue-950/30 border-blue-400 dark:border-blue-700'
                            : 'bg-[#FAFAF7] dark:bg-[#0B1120] border-stone-200/90 dark:border-slate-800'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">
                            {category.name}
                          </span>
                          <span className="font-mono-num text-xs font-semibold text-blue-700 dark:text-blue-400">
                            {completed}/{total}
                          </span>
                        </div>
                        {category.banglaName && (
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {category.banglaName}
                          </div>
                        )}
                        <div className="h-1.5 w-full rounded-full bg-[#EAE9E2] dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-blue-700 dark:bg-blue-500"
                            style={{ width: `${catPct}%` }}
                          />
                        </div>
                      </button>
                    );
                  }
                )}
              </div>
            </div>

            {/* Jump List inside Drawer */}
            {filteredStructures.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-stone-200/80 dark:border-slate-800">
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Structures in View ({filteredStructures.length})
                </div>
                <div className="space-y-1.5">
                  {filteredStructures.slice(0, indexDisplayLimit).map((s, idx) => {
                    const isCurrent = !showCompletion && idx === safeIndex;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => handleJumpToStructure(s.id)}
                        className={`w-full text-left px-3 py-2.5 min-h-[44px] rounded-xl text-xs font-medium border flex items-center justify-between gap-2 ${
                          isCurrent
                            ? 'bg-blue-700 text-white border-blue-700'
                            : 'bg-[#FAFAF7] dark:bg-[#0B1120] border-stone-200/90 dark:border-slate-800 text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        <span className="truncate">
                          <strong className="font-mono-num mr-1.5">#{s.structureNumber}</strong>
                          {s.title}
                        </span>
                        <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-70" />
                      </button>
                    );
                  })}
                  {filteredStructures.length > indexDisplayLimit && (
                    <button
                      type="button"
                      onClick={() => setIndexDisplayLimit((n) => n + 60)}
                      className="w-full py-2.5 min-h-[44px] rounded-xl text-xs font-semibold border border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-[#F7F7F4] dark:hover:bg-slate-800 transition-colors"
                    >
                      Load More ({filteredStructures.length - indexDisplayLimit} remaining)
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
