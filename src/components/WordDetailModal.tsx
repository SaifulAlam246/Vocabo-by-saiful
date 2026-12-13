import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, Copy, Star, Volume2, X } from 'lucide-react';
import { Lesson, VocabWord } from '../types/vocab';
import {
  isSpeechSynthesisSupported,
  PronunciationAccent,
  speakEnglishText,
  stopSpeech,
} from '../utils/speech';

export interface WordOccurrence {
  word: VocabWord;
  lesson: Lesson;
}

interface WordDetailModalProps {
  occurrences: WordOccurrence[];
  initialIndex?: number;
  onClose: () => void;
  onToggleFavorite: (lessonId: string, wordId: string) => void;
  onOpenLesson: (lessonId: string) => void;
  onCopy: (text: string, label: string) => void;
}

export const WordDetailModal: React.FC<WordDetailModalProps> = ({
  occurrences,
  initialIndex = 0,
  onClose,
  onToggleFavorite,
  onOpenLesson,
  onCopy,
}) => {
  const [activeIdx, setActiveIdx] = useState(
    Math.min(initialIndex, Math.max(0, occurrences.length - 1))
  );
  const [speakingAccent, setSpeakingAccent] = useState<PronunciationAccent | null>(null);
  const speechSupported = useMemo(() => isSpeechSynthesisSupported(), []);

  useEffect(() => {
    return () => {
      stopSpeech();
    };
  }, []);

  if (occurrences.length === 0) return null;

  const current = occurrences[activeIdx] ?? occurrences[0];
  const { word, lesson } = current;

  const handleSpeak = (accent: PronunciationAccent) => {
    speakEnglishText(word.word, accent, {
      onStart: () => setSpeakingAccent(accent),
      onEnd: () => setSpeakingAccent((prev) => (prev === accent ? null : prev)),
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="word-modal-title"
    >
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 shadow-2xl">
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-start justify-between gap-4 px-6 py-4 bg-white dark:bg-[#111827] border-b border-stone-200/90 dark:border-slate-800">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-mono-num">Part {lesson.partNumber}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-num">Lesson {lesson.lessonCode}</span>
              {word.partOfSpeech && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="italic">{word.partOfSpeech}</span>
                </>
              )}
              {word.cefrLevel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-num font-semibold text-blue-700 dark:text-blue-400">
                    {word.cefrLevel}
                  </span>
                </>
              )}
            </div>
            <h2
              id="word-modal-title"
              className="mt-1 font-display font-bold text-2xl sm:text-3xl tracking-tight text-slate-900 dark:text-slate-100 break-words"
            >
              {word.word}
            </h2>
            {speechSupported && (
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleSpeak('en-GB')}
                  aria-label="British Pronunciation"
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-[36px] rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                    speakingAccent === 'en-GB'
                      ? 'border-blue-700 bg-blue-700 text-white'
                      : 'border-stone-200 dark:border-slate-700 bg-[#F7F7F4] dark:bg-[#0B1120] text-slate-700 dark:text-slate-200 hover:border-blue-600'
                  }`}
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>🇬🇧 UK</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSpeak('en-US')}
                  aria-label="American Pronunciation"
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-[36px] rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                    speakingAccent === 'en-US'
                      ? 'border-blue-700 bg-blue-700 text-white'
                      : 'border-stone-200 dark:border-slate-700 bg-[#F7F7F4] dark:bg-[#0B1120] text-slate-700 dark:text-slate-200 hover:border-blue-600'
                  }`}
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>🇺🇸 US</span>
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() =>
                onCopy(
                  `${word.word} — ${word.banglaMeaning}\nExample: ${word.exampleSentence}`,
                  `"${word.word}"`
                )
              }
              aria-label="Copy word details"
              className="inline-flex items-center justify-center w-11 h-11 sm:w-10 sm:h-10 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-stone-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800"
            >
              <Copy className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onToggleFavorite(lesson.id, word.id)}
              aria-label="Toggle favorite"
              className={`inline-flex items-center justify-center w-11 h-11 sm:w-10 sm:h-10 rounded-lg ${
                word.isFavorite
                  ? 'text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                  : 'text-slate-400 hover:text-amber-500 hover:bg-stone-100 dark:hover:bg-slate-800'
              }`}
            >
              <Star className={`w-4 h-4 ${word.isFavorite ? 'fill-current' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => {
                stopSpeech();
                onClose();
              }}
              aria-label="Close modal"
              className="inline-flex items-center justify-center w-11 h-11 sm:w-10 sm:h-10 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-stone-100 dark:hover:text-slate-200 dark:hover:bg-slate-800"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* If duplicated across multiple lessons, let user switch between occurrences */}
        {occurrences.length > 1 && (
          <div className="px-6 py-3 bg-[#F7F7F4] dark:bg-[#0B1120] border-b border-stone-200/90 dark:border-slate-800">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
              Appears in {occurrences.length} lessons — select context:
            </div>
            <div className="flex flex-wrap gap-1.5">
              {occurrences.map((occ, idx) => (
                <button
                  key={`${occ.lesson.id}_${occ.word.id}`}
                  type="button"
                  onClick={() => {
                    stopSpeech();
                    setSpeakingAccent(null);
                    setActiveIdx(idx);
                  }}
                  className={`px-3 py-1.5 min-h-[44px] sm:min-h-[32px] rounded-md text-xs font-medium transition-colors font-mono-num ${
                    idx === activeIdx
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

        {/* Body */}
        <div className="p-6 space-y-5">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400 mb-1">
              Bangla Meaning
            </div>
            <p className="text-lg sm:text-xl font-semibold text-blue-800 dark:text-blue-300 leading-relaxed">
              {word.banglaMeaning || '—'}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-stone-200/80 dark:border-slate-800">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400 mb-1">
                Example Sentence
              </div>
              <p className="text-sm sm:text-base text-slate-800 dark:text-slate-200 leading-relaxed">
                {word.exampleSentence || '—'}
              </p>
            </div>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400 mb-1">
                বাংলা অনুবাদ
              </div>
              <p className="text-sm sm:text-base text-slate-700 dark:text-slate-300 leading-relaxed">
                {word.banglaTranslation || '—'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-stone-200/80 dark:border-slate-800">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400 mb-1.5">
                Synonyms
              </div>
              {word.synonyms.length > 0 ? (
                <ul className="space-y-1 text-sm text-slate-800 dark:text-slate-200">
                  {word.synonyms.map((s, idx) => (
                    <li key={idx}>
                      <span className="font-medium">{s.term}</span>
                      {s.meaning && (
                        <span className="text-slate-500 dark:text-slate-400"> ({s.meaning})</span>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <span className="text-sm text-slate-400">—</span>
              )}
            </div>

            <div>
              <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400 mb-1.5">
                Antonyms
              </div>
              {word.antonyms.length > 0 ? (
                <ul className="space-y-1 text-sm text-slate-800 dark:text-slate-200">
                  {word.antonyms.map((a, idx) => (
                    <li key={idx}>
                      <span className="font-medium">{a.term}</span>
                      {a.meaning && (
                        <span className="text-slate-500 dark:text-slate-400"> ({a.meaning})</span>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <span className="text-sm text-slate-400">—</span>
              )}
            </div>
          </div>

          <div className="pt-4 border-t border-stone-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Revision status:{' '}
              <span className="font-medium text-slate-800 dark:text-slate-200 capitalize">
                {word.revisionStatus}
              </span>
              {word.reviewCount > 0 && (
                <span className="font-mono-num"> · Reviewed {word.reviewCount}×</span>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                stopSpeech();
                onClose();
                onOpenLesson(lesson.id);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[44px] rounded-lg text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 transition-colors whitespace-nowrap"
            >
              <span>Open Lesson {lesson.lessonCode}</span>
              <ArrowUpRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
