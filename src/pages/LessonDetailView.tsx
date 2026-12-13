import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpenText,
  CheckCircle2,
  Edit3,
  RotateCcw,
  RotateCw,
  Trash2,
} from 'lucide-react';
import { Lesson } from '../types/vocab';
import { VocabularyCard } from '../components/VocabularyCard';
import { stopSpeech } from '../utils/speech';

interface LessonDetailViewProps {
  lesson: Lesson;
  prevLesson: Lesson | null;
  nextLesson: Lesson | null;
  canManageContent?: boolean;
  onBack: () => void;
  onOpenLesson: (lessonId: string) => void;
  onOpenReadingMode?: (lessonId: string) => void;
  onEditLesson: (lessonId: string) => void;
  onDeleteLesson: (lesson: Lesson) => void;
  onToggleComplete: (lessonId: string) => void;
  onEnsureCompleted?: (lessonId: string) => void;
  onWordProgressChange?: (lessonId: string, wordIndex: number, wordId?: string) => void;
  onToggleFavoriteWord: (lessonId: string, wordId: string) => void;
  onStartLessonRevision: (lessonId: string) => void;
  onCopy: (text: string, label: string) => void;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export const LessonDetailView: React.FC<LessonDetailViewProps> = ({
  lesson,
  prevLesson,
  nextLesson,
  canManageContent = true,
  onBack,
  onOpenLesson,
  onOpenReadingMode,
  onEditLesson,
  onDeleteLesson,
  onToggleComplete,
  onEnsureCompleted,
  onWordProgressChange,
  onToggleFavoriteWord,
  onStartLessonRevision,
  onCopy,
}) => {
  const totalWords = lesson.words.length;
  const clampWordIndex = useCallback(
    (idx?: number) => {
      if (totalWords <= 0) return 0;
      const raw = typeof idx === 'number' && Number.isFinite(idx) ? Math.floor(idx) : 0;
      return Math.min(Math.max(raw, 0), totalWords - 1);
    },
    [totalWords]
  );

  const [currentWordIndex, setCurrentWordIndex] = useState(() =>
    clampWordIndex(lesson.currentWordIndex)
  );
  const [showCompletion, setShowCompletion] = useState(false);
  const [slideDirection, setSlideDirection] = useState<'next' | 'prev'>('next');

  const studyCardSectionRef = useRef<HTMLElement | null>(null);
  const hasNavigatedWordsRef = useRef(false);
  const lastLessonIdRef = useRef<string>(lesson.id);

  const safeWordIndex = totalWords > 0 ? Math.min(Math.max(currentWordIndex, 0), totalWords - 1) : 0;
  const currentWord = totalWords > 0 ? lesson.words[safeWordIndex] : undefined;
  const isFirstWord = safeWordIndex === 0;
  const isLastWord = totalWords > 0 && safeWordIndex === totalWords - 1;

  const scrollStudyCardToTop = useCallback(() => {
    if (typeof window === 'undefined') return;
    const behavior: ScrollBehavior = prefersReducedMotion() ? 'auto' : 'smooth';
    const performScroll = () => {
      const targetEl = studyCardSectionRef.current;
      if (!targetEl || typeof targetEl.scrollIntoView !== 'function') return;
      targetEl.scrollIntoView({ behavior, block: 'start' });
    };
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(performScroll);
    } else {
      performScroll();
    }
  }, []);

  // Restore saved card position and stop any active pronunciation when switching lessons or unmounting
  useEffect(() => {
    stopSpeech();
    lastLessonIdRef.current = lesson.id;
    hasNavigatedWordsRef.current = false;
    setCurrentWordIndex(clampWordIndex(lesson.currentWordIndex));
    setShowCompletion(false);
    setSlideDirection('next');
    return () => {
      stopSpeech();
    };
    // Only reset navigation state when lesson.id changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lesson.id]);

  // Apply cloud-restored word position if hydration finishes before manual card navigation
  useEffect(() => {
    if (lastLessonIdRef.current !== lesson.id || hasNavigatedWordsRef.current) return;
    if (typeof lesson.currentWordIndex === 'number') {
      setCurrentWordIndex(clampWordIndex(lesson.currentWordIndex));
    }
  }, [clampWordIndex, lesson.currentWordIndex, lesson.id]);

  // Keep index valid if words array shrinks (e.g. admin deletes a word)
  useEffect(() => {
    if (totalWords === 0) {
      setCurrentWordIndex(0);
      setShowCompletion(false);
    } else if (currentWordIndex >= totalWords) {
      setCurrentWordIndex(totalWords - 1);
    }
  }, [totalWords, currentWordIndex]);

  const handlePreviousWord = useCallback(() => {
    if (totalWords === 0) return;
    stopSpeech();
    hasNavigatedWordsRef.current = true;
    if (showCompletion) {
      const targetIdx = totalWords - 1;
      setSlideDirection('prev');
      setShowCompletion(false);
      setCurrentWordIndex(targetIdx);
      onWordProgressChange?.(lesson.id, targetIdx, lesson.words[targetIdx]?.id);
      scrollStudyCardToTop();
      return;
    }
    if (safeWordIndex <= 0) return;
    const prevIdx = safeWordIndex - 1;
    setSlideDirection('prev');
    setCurrentWordIndex(prevIdx);
    onWordProgressChange?.(lesson.id, prevIdx, lesson.words[prevIdx]?.id);
    scrollStudyCardToTop();
  }, [
    lesson.id,
    lesson.words,
    onWordProgressChange,
    safeWordIndex,
    scrollStudyCardToTop,
    showCompletion,
    totalWords,
  ]);

  const handleNextWord = useCallback(() => {
    if (totalWords === 0 || showCompletion) return;
    stopSpeech();
    hasNavigatedWordsRef.current = true;
    setSlideDirection('next');
    if (safeWordIndex >= totalWords - 1) {
      onWordProgressChange?.(lesson.id, totalWords - 1, currentWord?.id);
      if (!lesson.completed) {
        onEnsureCompleted?.(lesson.id);
      }
      setShowCompletion(true);
      scrollStudyCardToTop();
    } else {
      const nextIdx = safeWordIndex + 1;
      setCurrentWordIndex(nextIdx);
      onWordProgressChange?.(lesson.id, nextIdx, lesson.words[nextIdx]?.id);
      scrollStudyCardToTop();
    }
  }, [
    currentWord?.id,
    lesson.completed,
    lesson.id,
    lesson.words,
    onEnsureCompleted,
    onWordProgressChange,
    safeWordIndex,
    scrollStudyCardToTop,
    showCompletion,
    totalWords,
  ]);

  const handleRestartLessonWords = useCallback(() => {
    stopSpeech();
    hasNavigatedWordsRef.current = true;
    setSlideDirection('prev');
    setCurrentWordIndex(0);
    setShowCompletion(false);
    onWordProgressChange?.(lesson.id, 0, lesson.words[0]?.id);
    scrollStudyCardToTop();
  }, [lesson.id, lesson.words, onWordProgressChange, scrollStudyCardToTop]);

  // Keyboard ArrowLeft / ArrowRight support for desktop learners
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
        if (!showCompletion && safeWordIndex === 0) return;
        event.preventDefault();
        handlePreviousWord();
      } else if (event.key === 'ArrowRight') {
        if (showCompletion || totalWords === 0) return;
        event.preventDefault();
        handleNextWord();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handlePreviousWord, handleNextWord, safeWordIndex, showCompletion, totalWords]);

  const progressCurrent = showCompletion ? totalWords : totalWords > 0 ? safeWordIndex + 1 : 0;
  const progressPercent =
    totalWords > 0 ? Math.round((progressCurrent / totalWords) * 100) : 0;

  return (
    <div className="max-w-3xl mx-auto space-y-4 sm:space-y-6">
      {/* Top Breadcrumb & Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 no-print">
        <button
          type="button"
          onClick={() => {
            stopSpeech();
            onBack();
          }}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 min-h-[44px] pr-2"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Lessons</span>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenReadingMode && (
            <button
              type="button"
              onClick={() => {
                stopSpeech();
                onOpenReadingMode(lesson.id);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] sm:min-h-[40px] rounded-xl text-xs font-semibold bg-blue-50 dark:bg-blue-950/40 border border-blue-200/90 dark:border-blue-800/70 text-blue-800 dark:text-blue-300 hover:bg-blue-100/80 dark:hover:bg-blue-900/50 transition-colors whitespace-nowrap"
            >
              <BookOpenText className="w-3.5 h-3.5" />
              <span>Reading Mode</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              stopSpeech();
              onStartLessonRevision(lesson.id);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] sm:min-h-[40px] rounded-xl text-xs font-medium bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-[#F7F7F4] dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <RotateCw className="w-3.5 h-3.5" />
            <span>Revise Lesson</span>
          </button>

          {canManageContent && (
            <>
              <button
                type="button"
                onClick={() => {
                  stopSpeech();
                  onEditLesson(lesson.id);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] sm:min-h-[40px] rounded-xl text-xs font-medium bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-[#F7F7F4] dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Edit</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  stopSpeech();
                  onDeleteLesson(lesson);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] sm:min-h-[40px] rounded-xl text-xs font-medium bg-white dark:bg-[#111827] border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Compact Lesson Header + Progress Bar */}
      <section className="rounded-2xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-4 sm:p-6 space-y-3.5 sm:space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-blue-700 dark:text-blue-400 font-mono-num">
              <span>Part {lesson.partNumber}</span>
              <span aria-hidden="true">→</span>
              <span>Lesson {lesson.lessonCode}</span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className="text-slate-500 dark:text-slate-400">
                Words {lesson.wordRangeStart}–{lesson.wordRangeEnd}
              </span>
            </div>
            <h1 className="mt-1 font-display font-bold text-xl sm:text-2xl tracking-tight text-slate-900 dark:text-slate-100">
              Part {lesson.partNumber} · Lesson {lesson.lessonCode}
            </h1>
          </div>

          <button
            type="button"
            onClick={() => onToggleComplete(lesson.id)}
            aria-pressed={lesson.completed}
            className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl text-sm font-semibold transition-colors whitespace-nowrap no-print ${
              lesson.completed
                ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                : 'bg-blue-700 text-white hover:bg-blue-800'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{lesson.completed ? 'Lesson Completed' : 'Mark as Completed'}</span>
          </button>
        </div>

        {/* Progress Readout & Bar */}
        {totalWords > 0 && (
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-300">
              <span className="font-mono-num">
                {showCompletion
                  ? `Completed ${totalWords} of ${totalWords} words`
                  : `${safeWordIndex + 1} of ${totalWords}`}
              </span>
              <span className="font-mono-num text-slate-500 dark:text-slate-400">
                {progressPercent}%
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="Lesson vocabulary progress"
              aria-valuemin={0}
              aria-valuemax={totalWords}
              aria-valuenow={progressCurrent}
              className="h-2 w-full rounded-full bg-[#EAE9E2] dark:bg-slate-800 overflow-hidden"
            >
              <div
                className="h-full rounded-full bg-gradient-to-r from-blue-700 to-blue-500 dark:from-blue-600 dark:to-blue-400 transition-all duration-200 ease-out"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        )}
      </section>

      {/* Main Single-Word Study Area */}
      <section
        ref={studyCardSectionRef}
        aria-label="Vocabulary Study Card"
        className="scroll-mt-16 lg:scroll-mt-6"
      >
        {totalWords === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-8 text-center space-y-3">
            <h2 className="font-display font-semibold text-lg text-slate-900 dark:text-slate-100">
              No vocabulary words in this lesson yet
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {canManageContent
                ? 'Edit this lesson to add vocabulary words.'
                : 'Please check back after words are added to this lesson.'}
            </p>
          </div>
        ) : showCompletion ? (
          <div className="sv-card-enter-next rounded-2xl bg-gradient-to-b from-white to-[#F7F9FC] dark:from-[#111827] dark:to-[#0F172A] border border-stone-200/90 dark:border-slate-800 shadow-[0_14px_34px_-16px_rgba(15,23,42,0.12)] p-6 sm:p-10 text-center space-y-6">
            <div className="mx-auto w-12 h-12 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200/80 dark:border-emerald-800/70 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="w-6 h-6" />
            </div>

            <div className="space-y-2 max-w-md mx-auto">
              <p className="text-xs font-semibold uppercase tracking-[0.1em] text-emerald-700 dark:text-emerald-400">
                Lesson Words Reviewed
              </p>
              <h2 className="font-display font-bold text-2xl sm:text-3xl text-slate-900 dark:text-slate-100">
                All {totalWords} words completed
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Continue to Reading Mode to read the lesson story, বাংলা সারাংশ, and Story Word
                Review in context.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 pt-2">
              {onOpenReadingMode && (
                <button
                  type="button"
                  onClick={() => {
                    stopSpeech();
                    onOpenReadingMode(lesson.id);
                  }}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[44px] rounded-xl text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 transition-colors"
                >
                  <BookOpenText className="w-4 h-4" />
                  <span>Open Reading Mode</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => onToggleComplete(lesson.id)}
                className={`inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[44px] rounded-xl text-sm font-semibold border transition-colors ${
                  lesson.completed
                    ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700'
                    : 'bg-white dark:bg-slate-900 border-stone-200/90 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-[#F7F7F4] dark:hover:bg-slate-800'
                }`}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{lesson.completed ? 'Lesson Marked Completed' : 'Mark Lesson Completed'}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-4 border-t border-stone-200/80 dark:border-slate-800">
              <button
                type="button"
                onClick={handlePreviousWord}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[44px] rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-stone-100 dark:hover:bg-slate-800 transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back to Word {totalWords}</span>
              </button>

              <button
                type="button"
                onClick={handleRestartLessonWords}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[44px] rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-stone-100 dark:hover:bg-slate-800 transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Review Words Again</span>
              </button>
            </div>
          </div>
        ) : currentWord ? (
          <div className="space-y-3.5 sm:space-y-4">
            <VocabularyCard
              key={currentWord.id}
              word={currentWord}
              wordNumber={safeWordIndex + 1}
              totalWords={totalWords}
              direction={slideDirection}
              onToggleFavorite={() => onToggleFavoriteWord(lesson.id, currentWord.id)}
              onCopy={onCopy}
            />

            {/* Single-Card Previous / Counter / Next Navigation */}
            <div className="flex items-center justify-between gap-2 sm:gap-3 rounded-2xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-3 sm:p-4 no-print">
              <button
                type="button"
                onClick={handlePreviousWord}
                disabled={isFirstWord}
                className="inline-flex items-center justify-center gap-1.5 sm:gap-2 px-4 sm:px-5 py-2.5 min-h-[44px] rounded-xl text-sm font-medium border border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-[#F7F7F4] dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Previous</span>
              </button>

              <div className="text-center px-1.5">
                <div className="font-mono-num text-sm font-semibold text-slate-800 dark:text-slate-100">
                  {safeWordIndex + 1} of {totalWords}
                </div>
                <div className="hidden sm:block text-[11px] text-slate-400 dark:text-slate-500">
                  Use ← / → keys
                </div>
              </div>

              <button
                type="button"
                onClick={handleNextWord}
                className="inline-flex items-center justify-center gap-1.5 sm:gap-2 px-4 sm:px-5 py-2.5 min-h-[44px] rounded-xl text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 transition-colors"
              >
                <span>{isLastWord ? 'Finish Lesson' : 'Next'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        ) : null}
      </section>

      {/* Previous / Next Lesson Navigation */}
      <nav
        aria-label="Lesson sequence navigation"
        className="pt-1 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 no-print"
      >
        {prevLesson ? (
          <button
            type="button"
            onClick={() => {
              stopSpeech();
              onOpenLesson(prevLesson.id);
            }}
            className="flex-1 sm:flex-initial inline-flex items-center justify-between sm:justify-start gap-3 px-4 py-3 min-h-[48px] rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 hover:border-blue-600/40 dark:hover:border-blue-500/40 text-left transition-colors"
          >
            <ArrowLeft className="w-4 h-4 text-slate-400 shrink-0" />
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Previous Lesson</div>
              <div className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">
                Lesson {prevLesson.lessonCode}
              </div>
            </div>
          </button>
        ) : (
          <div className="hidden sm:block" />
        )}

        {nextLesson && (
          <button
            type="button"
            onClick={() => {
              stopSpeech();
              onOpenLesson(nextLesson.id);
            }}
            className="flex-1 sm:flex-initial inline-flex items-center justify-between sm:justify-end gap-3 px-4 py-3 min-h-[48px] rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 hover:border-blue-600/40 dark:hover:border-blue-500/40 text-right transition-colors"
          >
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Next Lesson</div>
              <div className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">
                Lesson {nextLesson.lessonCode}
              </div>
            </div>
            <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
          </button>
        )}
      </nav>
    </div>
  );
};
