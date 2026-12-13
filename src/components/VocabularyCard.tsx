import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Loader2, Star, Volume2 } from 'lucide-react';
import { VocabWord } from '../types/vocab';
import {
  getAvailableSpeechVoices,
  getPreferredEnglishVoice,
  isSpeechSynthesisSupported,
  playPronunciation,
  PronunciationAccent,
  stopSpeech,
  subscribeToSpeechVoices,
} from '../utils/speech';

interface VocabularyCardProps {
  word: VocabWord;
  wordNumber: number;
  totalWords: number;
  direction?: 'next' | 'prev';
  onToggleFavorite: () => void;
  onCopy: (text: string, label: string) => void;
}

type AudioPlaybackStatus = 'idle' | 'loading' | 'playing';

export const VocabularyCard: React.FC<VocabularyCardProps> = React.memo(({
  word,
  wordNumber,
  totalWords,
  direction = 'next',
  onToggleFavorite,
  onCopy,
}) => {
  const [audioStatus, setAudioStatus] = useState<AudioPlaybackStatus>('idle');
  const [activeAccent, setActiveAccent] = useState<PronunciationAccent | null>(null);
  const [audioNotice, setAudioNotice] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<'word' | 'example' | null>(null);
  const [, setVoiceTick] = useState(0);

  const speechSupported = useMemo(() => isSpeechSynthesisSupported(), []);

  // Pre-warm speechSynthesis voices on mount so click-time speak() stays synchronous
  useEffect(() => {
    if (!speechSupported) return;
    getAvailableSpeechVoices();
    return subscribeToSpeechVoices(() => {
      setVoiceTick((t) => t + 1);
    });
  }, [speechSupported]);

  // Stop any playing audio and reset transient state when switching words or unmounting
  useEffect(() => {
    setAudioStatus('idle');
    setActiveAccent(null);
    setAudioNotice(null);
    setCopiedKey(null);
    return () => {
      stopSpeech();
    };
  }, [word.id]);

  const ukVoice = speechSupported ? getPreferredEnglishVoice('en-GB') : undefined;
  const usVoice = speechSupported ? getPreferredEnglishVoice('en-US') : undefined;

  const statusLabel =
    word.revisionStatus === 'known'
      ? 'Known'
      : word.revisionStatus === 'difficult'
        ? 'Difficult'
        : null;

  const copyPayload = `${word.word}${word.banglaMeaning ? ` — ${word.banglaMeaning}` : ''}${
    word.exampleSentence ? `\nExample: ${word.exampleSentence}` : ''
  }`;

  const handleCopyAction = (text: string, label: string, key: 'word' | 'example') => {
    onCopy(text, label);
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1400);
  };

  const handlePlayAccent = async (accent: PronunciationAccent) => {
    setAudioNotice(null);

    // If the user taps the currently active accent again, stop cleanly
    if (activeAccent === accent && audioStatus !== 'idle') {
      stopSpeech();
      setAudioStatus('idle');
      setActiveAccent(null);
      return;
    }

    setActiveAccent(accent);
    setAudioStatus('loading');

    const result = await playPronunciation(word.word, accent, {
      onLoading: () => {
        setActiveAccent(accent);
        setAudioStatus('loading');
      },
      onStart: () => {
        setActiveAccent(accent);
        setAudioStatus('playing');
      },
      onEnd: () => {
        setAudioStatus('idle');
        setActiveAccent((prev) => (prev === accent ? null : prev));
      },
      onUnavailable: (message) => {
        setAudioStatus('idle');
        setActiveAccent(null);
        setAudioNotice(message);
      },
    });

    if (!result.ok && result.reason !== 'cancelled') {
      setAudioStatus('idle');
      setActiveAccent(null);
      setAudioNotice(result.message);
    }
  };

  const isUkActive = activeAccent === 'en-GB' && audioStatus !== 'idle';
  const isUsActive = activeAccent === 'en-US' && audioStatus !== 'idle';
  const animationClass = direction === 'prev' ? 'sv-card-enter-prev' : 'sv-card-enter-next';

  return (
    <article
      className={`${animationClass} rounded-2xl bg-gradient-to-b from-white to-[#FAFAF7] dark:from-[#111827] dark:to-[#0F172A] border border-stone-200/90 dark:border-slate-800 shadow-[0_14px_34px_-16px_rgba(15,23,42,0.12)] dark:shadow-[0_16px_38px_-14px_rgba(0,0,0,0.5)] overflow-hidden`}
    >
      <div className="p-4 sm:p-8 space-y-5 sm:space-y-6">
        {/* Top Metadata & Card Utilities */}
        <div className="flex items-start justify-between gap-2 sm:gap-3">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-mono-num font-semibold text-blue-700 dark:text-blue-400">
              Word {wordNumber} of {totalWords}
            </span>
            {word.sourceNumber !== undefined && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono-num">
                  #{String(word.sourceNumber).padStart(2, '0')}
                </span>
              </>
            )}
            {word.partOfSpeech && (
              <>
                <span aria-hidden="true">·</span>
                <span className="italic text-slate-700 dark:text-slate-300 font-medium">
                  {word.partOfSpeech}
                </span>
              </>
            )}
            {word.cefrLevel && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono-num font-semibold text-slate-700 dark:text-slate-300">
                  {word.cefrLevel}
                </span>
              </>
            )}
            {statusLabel && (
              <>
                <span aria-hidden="true">·</span>
                <span
                  className={
                    word.revisionStatus === 'known'
                      ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                      : 'text-amber-700 dark:text-amber-400 font-semibold'
                  }
                >
                  {statusLabel}
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0 no-print">
            <button
              type="button"
              onClick={() => handleCopyAction(copyPayload, `"${word.word}"`, 'word')}
              aria-label={`Copy ${word.word}`}
              title="Copy word and example"
              className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-xl text-slate-500 hover:text-slate-900 hover:bg-stone-100/90 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800/80 transition-colors"
            >
              {copiedKey === 'word' ? (
                <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Copy className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              onClick={onToggleFavorite}
              aria-label={
                word.isFavorite ? `Remove ${word.word} from favorites` : `Favorite ${word.word}`
              }
              title={word.isFavorite ? 'Remove from favorites' : 'Save to favorites'}
              className={`inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-xl transition-colors ${
                word.isFavorite
                  ? 'text-amber-500 bg-amber-50/80 dark:bg-amber-950/40'
                  : 'text-slate-400 hover:text-amber-500 hover:bg-stone-100/90 dark:hover:bg-slate-800/80'
              }`}
            >
              <Star className={`w-4 h-4 ${word.isFavorite ? 'fill-current' : ''}`} />
            </button>
          </div>
        </div>

        {/* Hero English Word + Compact Dual Accent Pronunciation */}
        <div className="space-y-3.5">
          <h2 className="font-display font-bold text-3xl sm:text-4xl lg:text-[2.65rem] tracking-tight text-slate-900 dark:text-slate-50 leading-[1.12] break-words">
            {word.word}
          </h2>

          {/* Compact British (en-GB) & American (en-US) Audio Controls */}
          <div className="space-y-2 no-print">
            <div className="grid grid-cols-2 sm:inline-flex sm:flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handlePlayAccent('en-GB')}
                aria-label="British Pronunciation"
                aria-pressed={isUkActive}
                title={
                  ukVoice
                    ? `British English (${ukVoice.name} · ${ukVoice.lang})`
                    : 'British English (en-GB)'
                }
                className={`inline-flex items-center justify-center gap-2 px-3.5 sm:px-4 py-2 min-h-[44px] rounded-xl text-xs sm:text-sm font-medium border transition-colors ${
                  isUkActive
                    ? 'bg-blue-700 text-white border-blue-700 dark:bg-blue-600 dark:border-blue-500'
                    : 'bg-white/90 dark:bg-slate-900/80 border-stone-200/90 dark:border-slate-700/90 text-slate-800 dark:text-slate-100 hover:border-blue-600/50 hover:bg-blue-50/50 dark:hover:bg-slate-800'
                }`}
              >
                {isUkActive && audioStatus === 'loading' ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <Volume2 className="w-4 h-4 shrink-0" />
                )}
                <span>
                  {isUkActive && audioStatus === 'loading'
                    ? 'Loading UK…'
                    : isUkActive && audioStatus === 'playing'
                      ? 'Playing UK'
                      : '🇬🇧 British'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => void handlePlayAccent('en-US')}
                aria-label="American Pronunciation"
                aria-pressed={isUsActive}
                title={
                  usVoice
                    ? `American English (${usVoice.name} · ${usVoice.lang})`
                    : 'American English (en-US)'
                }
                className={`inline-flex items-center justify-center gap-2 px-3.5 sm:px-4 py-2 min-h-[44px] rounded-xl text-xs sm:text-sm font-medium border transition-colors ${
                  isUsActive
                    ? 'bg-blue-700 text-white border-blue-700 dark:bg-blue-600 dark:border-blue-500'
                    : 'bg-white/90 dark:bg-slate-900/80 border-stone-200/90 dark:border-slate-700/90 text-slate-800 dark:text-slate-100 hover:border-blue-600/50 hover:bg-blue-50/50 dark:hover:bg-slate-800'
                }`}
              >
                {isUsActive && audioStatus === 'loading' ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <Volume2 className="w-4 h-4 shrink-0" />
                )}
                <span>
                  {isUsActive && audioStatus === 'loading'
                    ? 'Loading US…'
                    : isUsActive && audioStatus === 'playing'
                      ? 'Playing US'
                      : '🇺🇸 American'}
                </span>
              </button>
            </div>

            {(!speechSupported || audioNotice) && (
              <p
                role="alert"
                aria-live="polite"
                className="text-xs text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/50 border border-amber-300/80 dark:border-amber-800/70 rounded-xl px-3.5 py-2.5 leading-relaxed"
              >
                {audioNotice ||
                  'Browser speech synthesis is unavailable in this environment, so audio pronunciation cannot be played here.'}
              </p>
            )}
          </div>
        </div>

        {/* Simple Bangla Meaning */}
        <section className="pt-4 sm:pt-5 border-t border-stone-200/80 dark:border-slate-800/90">
          <div className="text-[11px] font-semibold uppercase tracking-[0.09em] text-slate-500 dark:text-slate-400 mb-1.5">
            Simple Bangla Meaning
          </div>
          <p className="text-lg sm:text-xl font-semibold text-blue-800 dark:text-blue-300 leading-relaxed">
            {word.banglaMeaning || '—'}
          </p>
        </section>

        {/* Natural English Example & Bangla Translation */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-5 border-t border-stone-200/80 dark:border-slate-800/90">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.09em] text-slate-500 dark:text-slate-400">
                Natural English Example
              </span>
              {word.exampleSentence && (
                <button
                  type="button"
                  onClick={() =>
                    handleCopyAction(word.exampleSentence, 'Example sentence', 'example')
                  }
                  className="inline-flex items-center text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline min-h-[44px] sm:min-h-[28px] px-2 no-print"
                >
                  {copiedKey === 'example' ? 'Copied' : 'Copy'}
                </button>
              )}
            </div>
            <p className="text-base text-slate-800 dark:text-slate-100 leading-relaxed">
              {word.exampleSentence || '—'}
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-[0.09em] text-slate-500 dark:text-slate-400">
              Bangla Translation (বাংলা অনুবাদ)
            </div>
            <p className="text-base text-slate-700 dark:text-slate-300 leading-relaxed">
              {word.banglaTranslation || '—'}
            </p>
          </div>
        </section>

        {/* Synonyms & Antonyms with Bangla Meanings */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-5 border-t border-stone-200/80 dark:border-slate-800/90">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.09em] text-slate-500 dark:text-slate-400 mb-2">
              Synonyms
            </div>
            {word.synonyms.length > 0 ? (
              <ul className="space-y-1.5 text-sm text-slate-800 dark:text-slate-200">
                {word.synonyms.map((syn, idx) => (
                  <li key={`${syn.term}_${idx}`} className="leading-relaxed">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {syn.term}
                    </span>
                    {syn.meaning && (
                      <span className="text-slate-600 dark:text-slate-400"> ({syn.meaning})</span>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <span className="text-sm text-slate-400 dark:text-slate-500">—</span>
            )}
          </div>

          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.09em] text-slate-500 dark:text-slate-400 mb-2">
              Antonyms
            </div>
            {word.antonyms.length > 0 ? (
              <ul className="space-y-1.5 text-sm text-slate-800 dark:text-slate-200">
                {word.antonyms.map((ant, idx) => (
                  <li key={`${ant.term}_${idx}`} className="leading-relaxed">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {ant.term}
                    </span>
                    {ant.meaning && (
                      <span className="text-slate-600 dark:text-slate-400"> ({ant.meaning})</span>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <span className="text-sm text-slate-400 dark:text-slate-500">—</span>
            )}
          </div>
        </section>
      </div>
    </article>
  );
});
