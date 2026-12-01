import React, { useDeferredValue, useMemo, useState } from 'react';
import { FolderKanban, Layers, PlusCircle, Search } from 'lucide-react';
import { Lesson, PartRecord } from '../types/vocab';
import { groupLessonsIntoParts, sortLessons } from '../utils/numbering';
import { PartCard } from '../components/PartCard';
import { LessonCard } from '../components/LessonCard';

interface PartsAndLessonsViewProps {
  lessons: Lesson[];
  partRecords?: PartRecord[];
  lessonsPerPart: number;
  canManageContent?: boolean;
  onOpenLesson: (lessonId: string) => void;
  onEditLesson: (lessonId: string) => void;
  onDeleteLesson: (lesson: Lesson) => void;
  onToggleComplete: (lessonId: string) => void;
  onAddLesson: (preferredPartNumber?: number) => void;
}

const PARTS_PER_STEP = 12;
const LESSONS_PER_PAGE = 24;

export const PartsAndLessonsView: React.FC<PartsAndLessonsViewProps> = ({
  lessons,
  partRecords = [],
  lessonsPerPart,
  canManageContent = true,
  onOpenLesson,
  onEditLesson,
  onDeleteLesson,
  onToggleComplete,
  onAddLesson,
}) => {
  const [viewMode, setViewMode] = useState<'parts' | 'lessons'>('parts');
  const [selectedPart, setSelectedPart] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'completed' | 'incomplete'>('all');
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [visiblePartsCount, setVisiblePartsCount] = useState(PARTS_PER_STEP);
  const [lessonPage, setLessonPage] = useState(1);

  const parts = useMemo(
    () => groupLessonsIntoParts(lessons, lessonsPerPart, partRecords),
    [lessons, lessonsPerPart, partRecords]
  );

  const visibleParts = useMemo(
    () => parts.slice(0, visiblePartsCount),
    [parts, visiblePartsCount]
  );

  const partNumbers = useMemo(() => {
    return Array.from(new Set(lessons.map((l) => l.partNumber))).sort((a, b) => a - b);
  }, [lessons]);

  const filteredLessons = useMemo(() => {
    const sorted = sortLessons(lessons);
    const q = deferredQuery.trim().toLowerCase();

    return sorted.filter((lesson) => {
      if (selectedPart !== 'all' && lesson.partNumber !== Number(selectedPart)) return false;
      if (statusFilter === 'completed' && !lesson.completed) return false;
      if (statusFilter === 'incomplete' && lesson.completed) return false;
      if (q) {
        const matchCode = lesson.lessonCode.toLowerCase().includes(q);
        const matchWord = lesson.words.some(
          (w) =>
            w.word.toLowerCase().includes(q) || w.banglaMeaning.toLowerCase().includes(q)
        );
        if (!matchCode && !matchWord) return false;
      }
      return true;
    });
  }, [lessons, selectedPart, statusFilter, deferredQuery]);

  const totalLessonPages = Math.max(1, Math.ceil(filteredLessons.length / LESSONS_PER_PAGE));
  const safeLessonPage = Math.min(lessonPage, totalLessonPages);
  const pagedLessons = useMemo(() => {
    const start = (safeLessonPage - 1) * LESSONS_PER_PAGE;
    return filteredLessons.slice(start, start + LESSONS_PER_PAGE);
  }, [filteredLessons, safeLessonPage]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-blue-700 dark:text-blue-400">
            Curriculum Directory
          </p>
          <h1 className="mt-1 font-display font-bold text-2xl sm:text-3xl tracking-tight text-slate-900 dark:text-slate-100">
            Parts &amp; Lessons
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Each Part contains <span className="font-mono-num">{lessonsPerPart}</span> lessons (
            <span className="font-mono-num">{lessonsPerPart * 10}</span> words). Study, edit, or
            reassign lessons cleanly.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-[#F1F0EB] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('parts')}
              className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] sm:min-h-[34px] text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                viewMode === 'parts'
                  ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>By Part</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('lessons')}
              className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] sm:min-h-[34px] text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                viewMode === 'lessons'
                  ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <FolderKanban className="w-3.5 h-3.5" />
              <span>All Lessons</span>
            </button>
          </div>

          {canManageContent && (
            <button
              type="button"
              onClick={() => onAddLesson()}
              className="inline-flex items-center gap-2 px-4 py-2 min-h-[44px] rounded-lg text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 transition-colors whitespace-nowrap"
            >
              <PlusCircle className="w-4 h-4" />
              <span>Add New Lesson</span>
            </button>
          )}
        </div>
      </div>

      {viewMode === 'parts' ? (
        parts.length === 0 ? (
          <div className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-10 text-center">
            <Layers className="w-10 h-10 text-slate-300 dark:text-slate-700 mx-auto mb-3" />
            <h2 className="font-display font-semibold text-lg text-slate-900 dark:text-slate-100">
              No Parts Created Yet
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
              {canManageContent
                ? 'Add your first lesson to automatically create Part 1 and Lesson 1.1.'
                : 'No vocabulary lessons have been published yet. Please check back shortly.'}
            </p>
            {canManageContent && (
              <button
                type="button"
                onClick={() => onAddLesson(1)}
                className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 min-h-[44px] rounded-lg text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 transition-colors"
              >
                <PlusCircle className="w-4 h-4" />
                <span>Add Lesson 1.1</span>
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-5">
            <div className="grid grid-cols-1 gap-5">
              {visibleParts.map((part) => (
                <PartCard
                  key={part.partNumber}
                  part={part}
                  canManageContent={canManageContent}
                  onOpenLesson={onOpenLesson}
                  onAddLessonToPart={(partNum) => onAddLesson(partNum)}
                />
              ))}
            </div>

            {parts.length > visiblePartsCount && (
              <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setVisiblePartsCount((c) => c + PARTS_PER_STEP)}
                  className="px-5 py-2.5 min-h-[44px] rounded-lg text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 transition-colors"
                >
                  Load Next {Math.min(PARTS_PER_STEP, parts.length - visiblePartsCount)} Parts (
                  {parts.length - visiblePartsCount} remaining)
                </button>
                <button
                  type="button"
                  onClick={() => setVisiblePartsCount(parts.length)}
                  className="px-4 py-2.5 min-h-[44px] rounded-lg text-sm font-medium border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 transition-colors"
                >
                  Show All {parts.length} Parts
                </button>
              </div>
            )}
          </div>
        )
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-4 flex flex-col md:flex-row md:items-center gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setLessonPage(1);
                }}
                placeholder="Filter by lesson number (e.g. 1.1) or word..."
                className="w-full pl-10 pr-4 py-2 min-h-[44px] rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedPart}
                onChange={(e) => {
                  setSelectedPart(e.target.value);
                  setLessonPage(1);
                }}
                aria-label="Filter by Part"
                className="px-3 py-2 min-h-[44px] rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-700"
              >
                <option value="all">All Parts</option>
                {partNumbers.map((num) => (
                  <option key={num} value={String(num)}>
                    Part {num}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-1 p-1 bg-[#F1F0EB] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 rounded-lg">
                {(['all', 'incomplete', 'completed'] as const).map((status) => (
                  <button
                    key={status}
                    type="button"
                    onClick={() => {
                      setStatusFilter(status);
                      setLessonPage(1);
                    }}
                    className={`px-3 py-2 min-h-[40px] sm:min-h-[34px] text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      statusFilter === status
                        ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {status === 'all' ? 'All' : status === 'incomplete' ? 'In Progress' : 'Completed'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {filteredLessons.length === 0 ? (
            <div className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-10 text-center">
              <FolderKanban className="w-10 h-10 text-slate-300 dark:text-slate-700 mx-auto mb-3" />
              <h2 className="font-display font-semibold text-lg text-slate-900 dark:text-slate-100">
                No Lessons Found
              </h2>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                {lessons.length === 0
                  ? 'Add your first vocabulary lesson to get started.'
                  : 'Try clearing your search or status filters.'}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {pagedLessons.map((lesson) => (
                  <LessonCard
                    key={lesson.id}
                    lesson={lesson}
                    canManageContent={canManageContent}
                    onOpen={() => onOpenLesson(lesson.id)}
                    onEdit={() => onEditLesson(lesson.id)}
                    onDelete={() => onDeleteLesson(lesson)}
                    onToggleComplete={() => onToggleComplete(lesson.id)}
                  />
                ))}
              </div>

              {totalLessonPages > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400 pt-1">
                  <span className="font-mono-num">
                    Showing {(safeLessonPage - 1) * LESSONS_PER_PAGE + 1}–
                    {Math.min(safeLessonPage * LESSONS_PER_PAGE, filteredLessons.length)} of{' '}
                    {filteredLessons.length} lessons (Page {safeLessonPage} of {totalLessonPages})
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={safeLessonPage <= 1}
                      onClick={() => {
                        setLessonPage((p) => Math.max(1, p - 1));
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="px-4 py-2 min-h-[44px] sm:min-h-[36px] rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111827] font-medium text-slate-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 disabled:opacity-40"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={safeLessonPage >= totalLessonPages}
                      onClick={() => {
                        setLessonPage((p) => Math.min(totalLessonPages, p + 1));
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="px-4 py-2 min-h-[44px] sm:min-h-[36px] rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111827] font-medium text-slate-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
