import React, { useMemo, useState } from 'react';
import { ArrowUpRight, Copy, RotateCw, Star, Volume2 } from 'lucide-react';
import { Lesson } from '../types/vocab';
import { sortLessons } from '../utils/numbering';
import { WordOccurrence } from '../components/WordDetailModal';
import { isSpeechSynthesisSupported, speakEnglishText } from '../utils/speech';

interface FavoritesViewProps {
  lessons: Lesson[];
  onToggleFavoriteWord: (lessonId: string, wordId: string) => void;
  onOpenLesson: (lessonId: string) => void;
  onReviseFavorites: () => void;
  onCopy: (text: string, label: string) => void;
}

const FAVORITES_PER_PAGE = 24;

export const FavoritesView: React.FC<FavoritesViewProps> = ({
  lessons,
  onToggleFavoriteWord,
  onOpenLesson,
  onReviseFavorites,
  onCopy,
}) => {
  const [page, setPage] = useState(1);

  const favoriteItems = useMemo(() => {
    const items: WordOccurrence[] = [];
    for (const lesson of sortLessons(lessons)) {
      for (const word of lesson.words) {
        if (word.isFavorite) {
          items.push({ word, lesson });
        }
      }
    }
    return items;
  }, [lessons]);

  const totalPages = Math.max(1, Math.ceil(favoriteItems.length / FAVORITES_PER_PAGE));
  const safePage = Math.min(page, totalPages);
  const pagedFavorites = useMemo(() => {
    const start = (safePage - 1) * FAVORITES_PER_PAGE;
    return favoriteItems.slice(start, start + FAVORITES_PER_PAGE);
  }, [favoriteItems, safePage]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-blue-700 dark:text-blue-400">
            Personal Collection
          </p>
          <h1 className="mt-1 font-display font-bold text-2xl sm:text-3xl tracking-tight text-slate-900 dark:text-slate-100">
            Favorites
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Words you starred for quick access and focused revision.
          </p>
        </div>

        {favoriteItems.length > 0 && (
          <button
            type="button"
            onClick={onReviseFavorites}
            className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 transition-colors whitespace-nowrap"
          >
            <RotateCw className="w-4 h-4" />
            <span>Revise Favorites ({favoriteItems.length})</span>
          </button>
        )}
      </div>

      {favoriteItems.length === 0 ? (
        <div className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-10 text-center">
          <Star className="w-10 h-10 text-slate-300 dark:text-slate-700 mx-auto mb-3" />
          <h2 className="font-display font-semibold text-lg text-slate-900 dark:text-slate-100">
            No Favorite Words Yet
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
            Tap the star icon on any vocabulary card in a lesson or in the Vocabulary Library to
            save it here.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {pagedFavorites.map(({ word, lesson }) => (
              <article
                key={`${lesson.id}_${word.id}`}
                className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-5 flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-mono-num text-slate-500 dark:text-slate-400">
                        Part {lesson.partNumber} · Lesson {lesson.lessonCode}
                        {word.partOfSpeech ? ` · ${word.partOfSpeech}` : ''}
                      </div>
                      <h2 className="mt-1 font-display font-bold text-xl text-slate-900 dark:text-slate-100 break-words">
                        {word.word}
                      </h2>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {isSpeechSynthesisSupported() && (
                        <button
                          type="button"
                          onClick={() => speakEnglishText(word.word, 'en-US')}
                          aria-label={`Pronounce ${word.word}`}
                          title="Listen (US)"
                          className="inline-flex items-center justify-center w-11 h-11 sm:w-9 sm:h-9 rounded-lg text-slate-400 hover:text-blue-700 hover:bg-[#F7F7F4] dark:hover:text-blue-300 dark:hover:bg-slate-800 transition-colors"
                        >
                          <Volume2 className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          onCopy(
                            `${word.word} — ${word.banglaMeaning}\nExample: ${word.exampleSentence}`,
                            `"${word.word}"`
                          )
                        }
                        aria-label={`Copy ${word.word}`}
                        className="inline-flex items-center justify-center w-11 h-11 sm:w-9 sm:h-9 rounded-lg text-slate-400 hover:text-slate-900 hover:bg-[#F7F7F4] dark:hover:text-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleFavoriteWord(lesson.id, word.id)}
                        aria-label={`Remove ${word.word} from favorites`}
                        className="inline-flex items-center justify-center w-11 h-11 sm:w-9 sm:h-9 rounded-lg text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-950/40 transition-colors"
                      >
                        <Star className="w-4 h-4 fill-current" />
                      </button>
                    </div>
                  </div>

                  <p className="mt-2.5 text-base font-semibold text-blue-700 dark:text-blue-300">
                    {word.banglaMeaning || '—'}
                  </p>

                  {word.exampleSentence && (
                    <div className="mt-3 pt-3 border-t border-stone-200/80 dark:border-slate-800 space-y-1">
                      <p className="text-sm text-slate-700 dark:text-slate-300">
                        {word.exampleSentence}
                      </p>
                      {word.banglaTranslation && (
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {word.banglaTranslation}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-stone-200/80 dark:border-slate-800 flex items-center justify-between">
                  <span className="text-xs text-slate-500 dark:text-slate-400 capitalize">
                    Status: {word.revisionStatus === 'difficult' ? 'Need Practice' : word.revisionStatus}
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenLesson(lesson.id)}
                    className="inline-flex items-center gap-1 min-h-[44px] sm:min-h-[32px] px-2 text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    <span>Go to Lesson {lesson.lessonCode}</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </article>
            ))}
          </div>

          {totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400 pt-1">
              <span className="font-mono-num">
                Showing {(safePage - 1) * FAVORITES_PER_PAGE + 1}–
                {Math.min(safePage * FAVORITES_PER_PAGE, favoriteItems.length)} of{' '}
                {favoriteItems.length} favorites (Page {safePage} of {totalPages})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => {
                    setPage((p) => Math.max(1, p - 1));
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="px-4 py-2 min-h-[44px] sm:min-h-[36px] rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111827] font-medium text-slate-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => {
                    setPage((p) => Math.min(totalPages, p + 1));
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
  );
};
