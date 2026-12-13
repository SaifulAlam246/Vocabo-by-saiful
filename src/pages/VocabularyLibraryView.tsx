import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  BookMarked,
  Copy,
  Maximize2,
  Search,
  Star,
  Volume2,
} from 'lucide-react';
import { Lesson } from '../types/vocab';
import { sortLessons } from '../utils/numbering';
import { isSpeechSynthesisSupported, PronunciationAccent, speakEnglishText } from '../utils/speech';
import { WordOccurrence } from '../components/WordDetailModal';

interface VocabularyLibraryViewProps {
  lessons: Lesson[];
  onSelectWordOccurrences: (occurrences: WordOccurrence[]) => void;
  onToggleFavoriteWord: (lessonId: string, wordId: string) => void;
  onCopy: (text: string, label: string) => void;
  onOpenLesson?: (lessonId: string) => void;
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
const ITEMS_PER_PAGE = 60;

export const VocabularyLibraryView: React.FC<VocabularyLibraryViewProps> = ({
  lessons,
  onSelectWordOccurrences,
  onToggleFavoriteWord,
  onCopy,
  onOpenLesson,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [partFilter, setPartFilter] = useState<string>('all');
  const [lessonFilter, setLessonFilter] = useState<string>('all');
  const [letterFilter, setLetterFilter] = useState<string>('all');
  const [favoritesOnly, setFavoritesOnly] = useState<boolean>(false);
  const [groupDuplicates, setGroupDuplicates] = useState<boolean>(true);
  const [page, setPage] = useState<number>(1);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [selectedOccIdx, setSelectedOccIdx] = useState<number>(0);
  const [speakingAccent, setSpeakingAccent] = useState<PronunciationAccent | null>(null);

  const speechSupported = useMemo(() => isSpeechSynthesisSupported(), []);
  const sortedLessons = useMemo(() => sortLessons(lessons), [lessons]);

  const partNumbers = useMemo(
    () => Array.from(new Set(sortedLessons.map((l) => l.partNumber))).sort((a, b) => a - b),
    [sortedLessons]
  );

  const availableLessonsForFilter = useMemo(() => {
    if (partFilter === 'all') return sortedLessons;
    return sortedLessons.filter((l) => l.partNumber === Number(partFilter));
  }, [sortedLessons, partFilter]);

  const deferredSearchQuery = useDeferredValue(searchQuery);

  const filteredOccurrences = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    const results: WordOccurrence[] = [];

    for (const lesson of sortedLessons) {
      if (partFilter !== 'all' && lesson.partNumber !== Number(partFilter)) continue;
      if (lessonFilter !== 'all' && lesson.id !== lessonFilter) continue;

      for (const word of lesson.words) {
        if (favoritesOnly && !word.isFavorite) continue;
        if (
          letterFilter !== 'all' &&
          !word.word.trim().toUpperCase().startsWith(letterFilter)
        ) {
          continue;
        }
        if (q) {
          const inWord = word.word.toLowerCase().includes(q);
          const inMeaning = word.banglaMeaning.toLowerCase().includes(q);
          const inSynonyms = word.synonyms.some(
            (s) =>
              s.term.toLowerCase().includes(q) || (s.meaning?.toLowerCase().includes(q) ?? false)
          );
          const inAntonyms = word.antonyms.some(
            (a) =>
              a.term.toLowerCase().includes(q) || (a.meaning?.toLowerCase().includes(q) ?? false)
          );
          if (!inWord && !inMeaning && !inSynonyms && !inAntonyms) continue;
        }
        results.push({ word, lesson });
      }
    }

    return results;
  }, [sortedLessons, partFilter, lessonFilter, favoritesOnly, letterFilter, deferredSearchQuery]);

  const displayGroups = useMemo(() => {
    if (!groupDuplicates) {
      return filteredOccurrences.map((occ) => ({
        key: `${occ.lesson.id}_${occ.word.id}`,
        primary: occ,
        occurrences: [occ],
      }));
    }

    const map = new Map<string, WordOccurrence[]>();
    for (const occ of filteredOccurrences) {
      const normalizedKey = occ.word.word.trim().toLowerCase();
      const arr = map.get(normalizedKey) ?? [];
      arr.push(occ);
      map.set(normalizedKey, arr);
    }

    return Array.from(map.entries()).map(([key, occurrences]) => ({
      key,
      primary: occurrences[0],
      occurrences,
    }));
  }, [filteredOccurrences, groupDuplicates]);

  const totalPages = Math.max(1, Math.ceil(displayGroups.length / ITEMS_PER_PAGE));
  const safePage = Math.min(page, totalPages);
  const pagedGroups = useMemo(() => {
    const start = (safePage - 1) * ITEMS_PER_PAGE;
    return displayGroups.slice(start, start + ITEMS_PER_PAGE);
  }, [displayGroups, safePage]);

  // Keep desktop inspector synced to an active visible entry
  const activeGroup = useMemo(() => {
    if (pagedGroups.length === 0) return null;
    if (selectedKey) {
      const found = pagedGroups.find((g) => g.key === selectedKey);
      if (found) return found;
    }
    return pagedGroups[0];
  }, [pagedGroups, selectedKey]);

  useEffect(() => {
    setSelectedOccIdx(0);
  }, [activeGroup?.key]);

  const activeOccurrence = activeGroup
    ? activeGroup.occurrences[Math.min(selectedOccIdx, activeGroup.occurrences.length - 1)] ??
      activeGroup.primary
    : null;

  const handleSelectEntry = (key: string, occurrences: WordOccurrence[]) => {
    setSelectedKey(key);
    setSelectedOccIdx(0);
    // On mobile/tablet (< lg), open modal directly for clear detail viewing
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      onSelectWordOccurrences(occurrences);
    }
  };

  const handleSpeak = (text: string, accent: PronunciationAccent) => {
    speakEnglishText(text, accent, {
      onStart: () => setSpeakingAccent(accent),
      onEnd: () => setSpeakingAccent((prev) => (prev === accent ? null : prev)),
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.08em] text-blue-700 dark:text-blue-400">
            Dictionary &amp; Reference
          </p>
          <h1 className="mt-1 font-display font-bold text-2xl sm:text-3xl tracking-tight text-slate-900 dark:text-slate-100">
            Vocabulary Library
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Search English headwords, Bangla meanings, synonyms, and antonyms with US/UK audio.
          </p>
        </div>

        <div className="text-xs font-mono-num text-slate-500 dark:text-slate-400">
          {filteredOccurrences.length} entries · {displayGroups.length} unique shown
        </div>
      </div>

      {/* Search & Filter Panel */}
      <section className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search English word, Bangla meaning, synonyms, antonyms..."
              className="w-full pl-10 pr-4 py-2.5 min-h-[44px] rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={partFilter}
              onChange={(e) => {
                setPartFilter(e.target.value);
                setLessonFilter('all');
                setPage(1);
              }}
              aria-label="Filter by Part"
              className="px-3 py-2 min-h-[44px] rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200 dark:border-slate-800 text-base sm:text-sm text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-700"
            >
              <option value="all">All Parts</option>
              {partNumbers.map((num) => (
                <option key={num} value={String(num)}>
                  Part {num}
                </option>
              ))}
            </select>

            <select
              value={lessonFilter}
              onChange={(e) => {
                setLessonFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by Lesson"
              className="px-3 py-2 min-h-[44px] rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200 dark:border-slate-800 text-base sm:text-sm text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-700"
            >
              <option value="all">All Lessons</option>
              {availableLessonsForFilter.map((l) => (
                <option key={l.id} value={l.id}>
                  Lesson {l.lessonCode}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => {
                setFavoritesOnly((v) => !v);
                setPage(1);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
                favoritesOnly
                  ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                  : 'border-stone-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-stone-100/80 dark:hover:bg-slate-800'
              }`}
            >
              <Star className={`w-3.5 h-3.5 ${favoritesOnly ? 'fill-current' : ''}`} />
              <span>Favorites</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setGroupDuplicates((v) => !v);
                setPage(1);
              }}
              className={`px-3 py-2 min-h-[44px] rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
                groupDuplicates
                  ? 'bg-blue-700/[0.08] dark:bg-blue-500/15 border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-300'
                  : 'border-stone-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-stone-100/80 dark:hover:bg-slate-800'
              }`}
            >
              {groupDuplicates ? 'Grouped Words' : 'All Occurrences'}
            </button>
          </div>
        </div>

        {/* Alphabet Filter Strip */}
        <div className="flex items-center gap-1 overflow-x-auto pb-1 pt-1 border-t border-stone-100 dark:border-slate-800/80">
          <button
            type="button"
            onClick={() => {
              setLetterFilter('all');
              setPage(1);
            }}
            className={`px-3.5 py-1.5 min-h-[44px] sm:min-h-[28px] rounded-md text-xs font-medium shrink-0 transition-colors ${
              letterFilter === 'all'
                ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                : 'text-slate-500 hover:bg-stone-100 dark:text-slate-400 dark:hover:bg-slate-800'
            }`}
          >
            All
          </button>
          {ALPHABET.map((letter) => (
            <button
              key={letter}
              type="button"
              onClick={() => {
                setLetterFilter(letter);
                setPage(1);
              }}
              className={`min-w-[40px] min-h-[44px] sm:min-w-[28px] sm:min-h-[28px] sm:w-7 sm:h-7 rounded-md text-xs font-mono-num font-medium shrink-0 transition-colors ${
                letterFilter === letter
                  ? 'bg-blue-700 text-white'
                  : 'text-slate-500 hover:bg-stone-100 dark:text-slate-400 dark:hover:bg-slate-800'
              }`}
            >
              {letter}
            </button>
          ))}
        </div>
      </section>

      {/* Master-Detail Dictionary Split */}
      {displayGroups.length === 0 ? (
        <div className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-12 text-center">
          <BookMarked className="w-10 h-10 text-slate-300 dark:text-slate-700 mx-auto mb-3" />
          <h2 className="font-display font-semibold text-lg text-slate-900 dark:text-slate-100">
            No Vocabulary Words Match
          </h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Try adjusting your search query or clearing filters.
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Index Column */}
            <div className="lg:col-span-5 rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 divide-y divide-stone-200/70 dark:divide-slate-800 overflow-hidden">
              {pagedGroups.map(({ key, primary, occurrences }) => {
                const { word, lesson } = primary;
                const anyFavorite = occurrences.some((o) => o.word.isFavorite);
                const isSelected = activeGroup?.key === key;

                return (
                  <div
                    key={key}
                    className={`px-4 py-3.5 flex items-center justify-between gap-2 transition-colors ${
                      isSelected
                        ? 'lg:bg-blue-700/[0.06] lg:dark:bg-blue-500/10'
                        : 'hover:bg-[#F7F7F4]/80 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectEntry(key, occurrences)}
                      className="flex-1 text-left min-w-0 focus-visible:outline-none"
                    >
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span
                          className={`font-display font-semibold text-base ${
                            isSelected
                              ? 'lg:text-blue-800 lg:dark:text-blue-300 text-slate-900 dark:text-slate-100'
                              : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {word.word}
                        </span>
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {[
                            word.partOfSpeech,
                            word.cefrLevel,
                            occurrences.length > 1
                              ? `${occurrences.length} lessons`
                              : `L${lesson.lessonCode}`,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </div>
                      <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-300 truncate">
                        {word.banglaMeaning || '—'}
                      </p>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onToggleFavoriteWord(lesson.id, word.id)}
                        aria-label={`Favorite ${word.word}`}
                        className={`inline-flex items-center justify-center w-11 h-11 sm:w-9 sm:h-9 rounded-lg ${
                          anyFavorite
                            ? 'text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                            : 'text-slate-400 hover:text-amber-500 hover:bg-stone-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Star className={`w-4 h-4 ${anyFavorite ? 'fill-current' : ''}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectWordOccurrences(occurrences)}
                        aria-label={`Open full details for ${word.word}`}
                        className="lg:hidden px-3 py-2 min-h-[44px] rounded-lg text-xs font-medium border border-stone-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                      >
                        Details
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Right Desktop Dictionary Entry Inspector (Merriam-Webster inspired) */}
            {activeOccurrence && activeGroup && (
              <aside className="hidden lg:block lg:col-span-7 lg:sticky lg:top-8 rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 overflow-hidden">
                {/* Occurrence Switcher when grouped across lessons */}
                {activeGroup.occurrences.length > 1 && (
                  <div className="px-6 py-3 bg-[#F7F7F4] dark:bg-[#0B1120] border-b border-stone-200/90 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Appears in {activeGroup.occurrences.length} lessons:
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {activeGroup.occurrences.map((occ, idx) => (
                        <button
                          key={`${occ.lesson.id}_${occ.word.id}`}
                          type="button"
                          onClick={() => setSelectedOccIdx(idx)}
                          className={`px-2.5 py-1 rounded-md text-xs font-mono-num font-medium transition-colors ${
                            idx === selectedOccIdx
                              ? 'bg-blue-700 text-white'
                              : 'bg-white dark:bg-[#111827] border border-stone-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-stone-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          Lesson {occ.lesson.lessonCode}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="p-7 space-y-6">
                  {/* Dictionary Headword Header */}
                  <div className="flex items-start justify-between gap-4 pb-5 border-b border-stone-200/80 dark:border-slate-800">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                        <span className="font-mono-num">
                          Part {activeOccurrence.lesson.partNumber}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num">
                          Lesson {activeOccurrence.lesson.lessonCode}
                        </span>
                        {activeOccurrence.word.partOfSpeech && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="italic text-slate-700 dark:text-slate-300">
                              {activeOccurrence.word.partOfSpeech}
                            </span>
                          </>
                        )}
                        {activeOccurrence.word.cefrLevel && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-num font-semibold text-blue-700 dark:text-blue-400">
                              {activeOccurrence.word.cefrLevel}
                            </span>
                          </>
                        )}
                      </div>

                      <h2 className="mt-2 font-display font-bold text-3xl tracking-tight text-slate-900 dark:text-slate-100 break-words">
                        {activeOccurrence.word.word}
                      </h2>

                      {speechSupported && (
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              handleSpeak(activeOccurrence.word.word, 'en-US')
                            }
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-md border text-xs font-medium transition-colors whitespace-nowrap ${
                              speakingAccent === 'en-US'
                                ? 'border-blue-700 bg-blue-700 text-white'
                                : 'border-stone-200 dark:border-slate-700 bg-[#F7F7F4] dark:bg-[#0B1120] text-slate-700 dark:text-slate-200 hover:border-blue-600'
                            }`}
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                            <span>Listen US</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleSpeak(activeOccurrence.word.word, 'en-GB')
                            }
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-md border text-xs font-medium transition-colors whitespace-nowrap ${
                              speakingAccent === 'en-GB'
                                ? 'border-blue-700 bg-blue-700 text-white'
                                : 'border-stone-200 dark:border-slate-700 bg-[#F7F7F4] dark:bg-[#0B1120] text-slate-700 dark:text-slate-200 hover:border-blue-600'
                            }`}
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                            <span>Listen UK</span>
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          onCopy(
                            `${activeOccurrence.word.word} — ${activeOccurrence.word.banglaMeaning}\nExample: ${activeOccurrence.word.exampleSentence}`,
                            `"${activeOccurrence.word.word}"`
                          )
                        }
                        aria-label={`Copy ${activeOccurrence.word.word}`}
                        title="Copy entry"
                        className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-stone-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onToggleFavoriteWord(
                            activeOccurrence.lesson.id,
                            activeOccurrence.word.id
                          )
                        }
                        aria-label="Toggle favorite"
                        title="Favorite"
                        className={`inline-flex items-center justify-center w-9 h-9 rounded-lg ${
                          activeOccurrence.word.isFavorite
                            ? 'text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                            : 'text-slate-400 hover:text-amber-500 hover:bg-stone-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Star
                          className={`w-4 h-4 ${
                            activeOccurrence.word.isFavorite ? 'fill-current' : ''
                          }`}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectWordOccurrences(activeGroup.occurrences)}
                        aria-label="Expand full entry dialog"
                        title="Open full modal"
                        className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-400 hover:text-slate-900 hover:bg-stone-100 dark:hover:text-slate-100 dark:hover:bg-slate-800"
                      >
                        <Maximize2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Primary Meaning */}
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400">
                      Bangla Meaning
                    </div>
                    <p className="mt-1.5 text-xl font-semibold text-blue-800 dark:text-blue-300 leading-relaxed">
                      {activeOccurrence.word.banglaMeaning || '—'}
                    </p>
                  </div>

                  {/* Example Sentence & Bangla Translation */}
                  <div className="pt-5 border-t border-stone-200/80 dark:border-slate-800 grid grid-cols-1 gap-4">
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400">
                        Example in Context
                      </div>
                      <p className="mt-1.5 text-base text-slate-900 dark:text-slate-100 leading-relaxed">
                        &ldquo;{activeOccurrence.word.exampleSentence || '—'}&rdquo;
                      </p>
                      {activeOccurrence.word.banglaTranslation && (
                        <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                          {activeOccurrence.word.banglaTranslation}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Synonyms & Antonyms */}
                  <div className="pt-5 border-t border-stone-200/80 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-6">
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400 mb-2">
                        Synonyms
                      </div>
                      {activeOccurrence.word.synonyms.length > 0 ? (
                        <ul className="space-y-1.5 text-sm text-slate-800 dark:text-slate-200">
                          {activeOccurrence.word.synonyms.map((s, idx) => (
                            <li key={idx}>
                              <span className="font-medium">{s.term}</span>
                              {s.meaning && (
                                <span className="text-slate-500 dark:text-slate-400">
                                  {' '}
                                  ({s.meaning})
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <span className="text-sm text-slate-400">—</span>
                      )}
                    </div>

                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400 mb-2">
                        Antonyms
                      </div>
                      {activeOccurrence.word.antonyms.length > 0 ? (
                        <ul className="space-y-1.5 text-sm text-slate-800 dark:text-slate-200">
                          {activeOccurrence.word.antonyms.map((a, idx) => (
                            <li key={idx}>
                              <span className="font-medium">{a.term}</span>
                              {a.meaning && (
                                <span className="text-slate-500 dark:text-slate-400">
                                  {' '}
                                  ({a.meaning})
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <span className="text-sm text-slate-400">—</span>
                      )}
                    </div>
                  </div>

                  {/* Footer Status + Lesson Link */}
                  <div className="pt-5 border-t border-stone-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Status:{' '}
                      <span className="font-semibold text-slate-800 dark:text-slate-200 capitalize">
                        {activeOccurrence.word.revisionStatus}
                      </span>
                      {activeOccurrence.word.reviewCount > 0 && (
                        <span className="font-mono-num">
                          {' '}
                          · Reviewed {activeOccurrence.word.reviewCount}×
                        </span>
                      )}
                    </div>

                    {onOpenLesson && (
                      <button
                        type="button"
                        onClick={() => onOpenLesson(activeOccurrence.lesson.id)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 transition-colors whitespace-nowrap"
                      >
                        <span>Open Lesson {activeOccurrence.lesson.lessonCode}</span>
                        <ArrowUpRight className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              </aside>
            )}
          </div>

          {totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-mono-num">
                Showing {(safePage - 1) * ITEMS_PER_PAGE + 1}–
                {Math.min(safePage * ITEMS_PER_PAGE, displayGroups.length)} of{' '}
                {displayGroups.length} (Page {safePage} of {totalPages})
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
        </>
      )}
    </div>
  );
};
