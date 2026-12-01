import React, { useMemo } from 'react';
import { BookOpenText, Copy, Languages, ListChecks } from 'lucide-react';
import { StoryReviewItem, VocabWord } from '../types/vocab';
import { parseStoryWordReview } from '../utils/lessonParser';

interface StorySectionProps {
  story: string;
  banglaSummary: string;
  storyWordReview: StoryReviewItem[];
  storyWordReviewRaw?: string;
  words: VocabWord[];
  onCopy: (text: string, label: string) => void;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const SUFFIXES = ['ing', 'es', 'ed', 'ly', 's', 'd'];

export const StorySection: React.FC<StorySectionProps> = React.memo(
  ({
    story,
    banglaSummary,
    storyWordReview,
    storyWordReviewRaw,
    words,
    onCopy,
  }) => {
    const highlightConfig = useMemo(() => {
      const termSet = new Set<string>();
      const terms: string[] = [];

      for (const w of words) {
        const clean = w.word.trim();
        const lower = clean.toLowerCase();
        if (!clean || termSet.has(lower)) continue;
        termSet.add(lower);
        if (clean.length >= 2) {
          terms.push(clean);
        }
      }

      terms.sort((a, b) => b.length - a.length);
      const regex =
        terms.length > 0
          ? new RegExp(
              `\\b(${terms.map(escapeRegExp).join('|')})(?:s|es|ed|d|ing|ly)?\\b`,
              'gi'
            )
          : null;

      const isVocabToken = (token: string): boolean => {
        const lower = token.trim().toLowerCase();
        if (!lower) return false;
        if (termSet.has(lower)) return true;
        for (const suffix of SUFFIXES) {
          if (lower.endsWith(suffix) && lower.length > suffix.length + 1) {
            if (termSet.has(lower.slice(0, -suffix.length))) return true;
          }
        }
        return false;
      };

      return { regex, isVocabToken };
    }, [words]);

    const reviewItems = useMemo(
      () =>
        storyWordReviewRaw && storyWordReviewRaw.trim()
          ? parseStoryWordReview(storyWordReviewRaw)
          : storyWordReview,
      [storyWordReviewRaw, storyWordReview]
    );

    const renderedParagraphs = useMemo(() => {
      if (!story.trim()) {
        return (
          <p className="text-sm text-slate-400 italic">No story provided for this lesson.</p>
        );
      }

      const { regex, isVocabToken } = highlightConfig;
      const paragraphs = story.split(/\n+/).filter((p) => p.trim().length > 0);

      return paragraphs.map((paragraph, pIdx) => {
        const boldSegments = paragraph.split(/(\*\*[^*]+\*\*)/g);

        return (
          <p
            key={pIdx}
            className="text-base sm:text-[17px] leading-[1.75] text-slate-800 dark:text-slate-200"
          >
            {boldSegments.map((seg, sIdx) => {
              if (seg.startsWith('**') && seg.endsWith('**')) {
                const inner = seg.slice(2, -2);
                return (
                  <mark
                    key={sIdx}
                    className="bg-blue-50 dark:bg-blue-950/70 text-blue-800 dark:text-blue-200 font-semibold px-1 py-0.5 rounded border border-blue-200/60 dark:border-blue-800/50"
                  >
                    {inner}
                  </mark>
                );
              }

              if (!regex) return <React.Fragment key={sIdx}>{seg}</React.Fragment>;

              const parts = seg.split(regex);

              return (
                <React.Fragment key={sIdx}>
                  {parts.map((part, i) => {
                    const isMatch = i % 2 === 1 && isVocabToken(part);
                    if (isMatch) {
                      return (
                        <mark
                          key={i}
                          className="bg-blue-50 dark:bg-blue-950/70 text-blue-800 dark:text-blue-200 font-semibold px-1 py-0.5 rounded border border-blue-200/60 dark:border-blue-800/50"
                        >
                          {part}
                        </mark>
                      );
                    }
                    return <React.Fragment key={i}>{part}</React.Fragment>;
                  })}
                </React.Fragment>
              );
            })}
          </p>
        );
      });
    }, [highlightConfig, story]);

    return (
      <div className="space-y-6">
        {/* English Story */}
        <section className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-5 sm:p-6 print-break-avoid">
          <div className="flex items-center justify-between gap-3 pb-4 border-b border-stone-200/80 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <BookOpenText className="w-5 h-5 text-blue-700 dark:text-blue-400 shrink-0" />
              <h2 className="font-display font-semibold text-lg text-slate-900 dark:text-slate-100">
                Story
              </h2>
            </div>
            {story && (
              <button
                type="button"
                onClick={() => onCopy(story.replace(/\*\*/g, ''), 'Story')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[44px] sm:min-h-[32px] rounded-lg text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 no-print"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy</span>
              </button>
            )}
          </div>
          <div className="mt-4 space-y-4">{renderedParagraphs}</div>
        </section>

        {/* Bangla Story Summary */}
        <section className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-5 sm:p-6 print-break-avoid">
          <div className="flex items-center justify-between gap-3 pb-4 border-b border-stone-200/80 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <Languages className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <h2 className="font-display font-semibold text-lg text-slate-900 dark:text-slate-100">
                বাংলা সারাংশ
              </h2>
            </div>
            {banglaSummary && (
              <button
                type="button"
                onClick={() => onCopy(banglaSummary, 'Bangla Summary')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[44px] sm:min-h-[32px] rounded-lg text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 no-print"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy</span>
              </button>
            )}
          </div>
          <div className="mt-4">
            {banglaSummary ? (
              <p className="text-base sm:text-[17px] leading-[1.8] text-slate-700 dark:text-slate-300 whitespace-pre-line">
                {banglaSummary}
              </p>
            ) : (
              <p className="text-sm text-slate-400 italic">
                No Bangla summary provided for this lesson.
              </p>
            )}
          </div>
        </section>

        {/* Story Word Review */}
        <section className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-5 sm:p-6 print-break-avoid">
          <div className="flex items-center gap-2.5 pb-4 border-b border-stone-200/80 dark:border-slate-800">
            <ListChecks className="w-5 h-5 text-blue-700 dark:text-blue-400 shrink-0" />
            <h2 className="font-display font-semibold text-lg text-slate-900 dark:text-slate-100">
              Story Word Review
            </h2>
          </div>

          <div className="mt-4">
            {reviewItems.length > 0 ? (
              <ul className="list-disc pl-5 space-y-2.5 text-sm sm:text-base text-slate-700 dark:text-slate-300 leading-relaxed">
                {reviewItems.map((item, idx) => (
                  <li key={item.id || idx} className="pl-1">
                    <strong className="font-semibold text-slate-900 dark:text-slate-100">
                      {item.word}
                    </strong>
                    {item.meaning && (
                      <span className="text-slate-500 dark:text-slate-400">
                        {' '}
                        ({item.meaning})
                      </span>
                    )}
                    {item.phrase ? (
                      <>
                        {' '}
                        <span aria-hidden="true">→</span>{' '}
                        <em className="italic text-slate-800 dark:text-slate-200">
                          {item.phrase}
                          {item.usage ? ':' : ''}
                        </em>
                        {item.usage ? <span> {item.usage}</span> : null}
                      </>
                    ) : item.usage ? (
                      <span>: {item.usage}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-400 italic">
                No Story Word Review provided for this lesson.
              </p>
            )}
          </div>
        </section>
      </div>
    );
  }
);

