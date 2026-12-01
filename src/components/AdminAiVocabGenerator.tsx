import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  FolderPlus,
  Layers,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { Lesson, PartRecord, VocabWord } from '../types/vocab';
import {
  AiGeneratedVocabItem,
  generateBatchVocabularyNotes,
  parseWordListInput,
  regenerateSingleVocabularyNote,
} from '../services/aiVocabService';
import { AiLessonSupplement, AiSaveDestination } from '../services/supabaseVocabService';
import { parseStoryWordReview, parseTermMeaningList } from '../utils/lessonParser';
import { computeNextLessonSlot, formatLessonCode, sortLessons } from '../utils/numbering';

interface AdminAiVocabGeneratorProps {
  parts: PartRecord[];
  lessons: Lesson[];
  lessonsPerPart: number;
  wordsPerLesson?: number;
  preferredPartNumber?: number;
  onSaveApprovedWords: (
    destination: AiSaveDestination,
    words: VocabWord[],
    supplement?: AiLessonSupplement
  ) => Promise<{ lessonId: string; lessonCode: string; partNumber: number; savedCount: number }>;
  onOpenLesson: (lessonId: string) => void;
  onBrowsePartsLessons?: () => void;
  onShowToast: (type: 'success' | 'error' | 'info' | 'warning', message: string) => void;
}

interface EditableAiCardState extends AiGeneratedVocabItem {
  synonymsInput: string;
  antonymsInput: string;
}

function formatTermMeanings(list: Array<{ term: string; meaning?: string }>): string {
  return list
    .map((item) => (item.meaning ? `${item.term} (${item.meaning})` : item.term))
    .join(', ');
}

function toEditableCard(item: AiGeneratedVocabItem): EditableAiCardState {
  return {
    ...item,
    synonymsInput: formatTermMeanings(item.synonyms),
    antonymsInput: formatTermMeanings(item.antonyms),
  };
}

export const AdminAiVocabGenerator: React.FC<AdminAiVocabGeneratorProps> = ({
  parts,
  lessons,
  lessonsPerPart,
  wordsPerLesson = 10,
  preferredPartNumber,
  onSaveApprovedWords,
  onOpenLesson,
  onBrowsePartsLessons,
  onShowToast,
}) => {
  const sortedLessons = useMemo(() => sortLessons(lessons), [lessons]);

  // Input state
  const [wordsInput, setWordsInput] = useState('');
  const [generating, setGenerating] = useState(false);
  const [generatingPhase, setGeneratingPhase] = useState('Generating 10 Words...');
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [lastUsedModel, setLastUsedModel] = useState<string | null>(null);
  const isGeneratingRef = useRef(false);
  const isSavingRef = useRef(false);

  // Preview & editing state
  const [entries, setEntries] = useState<EditableAiCardState[]>([]);
  const [story, setStory] = useState('');
  const [banglaSummary, setBanglaSummary] = useState('');
  const [storyWordReviewRaw, setStoryWordReviewRaw] = useState('');
  const [regeneratingId, setRegeneratingId] = useState<string | null>(null);
  const [replacementWordInput, setReplacementWordInput] = useState('');
  const [addingReplacement, setAddingReplacement] = useState(false);

  // Destination & explicit approval state
  const suggestedSlot = useMemo(() => {
    if (preferredPartNumber && preferredPartNumber >= 1) {
      const partLessons = sortedLessons.filter((l) => l.partNumber === preferredPartNumber);
      const usedIndices = new Set(partLessons.map((l) => l.lessonIndexInPart));
      let idx = 1;
      while (usedIndices.has(idx)) idx++;
      return {
        partNumber: preferredPartNumber,
        lessonIndexInPart: idx,
        lessonCode: formatLessonCode(preferredPartNumber, idx),
      };
    }
    return computeNextLessonSlot(sortedLessons, lessonsPerPart);
  }, [sortedLessons, lessonsPerPart, preferredPartNumber]);

  const [destinationMode, setDestinationMode] = useState<'new-lesson' | 'existing-lesson'>(
    'new-lesson'
  );
  const [targetPartNumber, setTargetPartNumber] = useState<number>(suggestedSlot.partNumber);
  const [targetLessonNumber, setTargetLessonNumber] = useState<number>(
    suggestedSlot.lessonIndexInPart
  );
  useEffect(() => {
    if (entries.length === 0) {
      setTargetPartNumber(suggestedSlot.partNumber);
      setTargetLessonNumber(suggestedSlot.lessonIndexInPart);
    }
  }, [suggestedSlot.partNumber, suggestedSlot.lessonIndexInPart, entries.length]);
  const [newLessonTitle, setNewLessonTitle] = useState<string>('');
  const [existingLessonId, setExistingLessonId] = useState<string>(
    () => sortedLessons[0]?.id ?? ''
  );
  const [adminApproved, setAdminApproved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedLessonResult, setSavedLessonResult] = useState<{
    lessonId: string;
    lessonCode: string;
    partNumber: number;
    savedCount: number;
  } | null>(null);

  // Available Part numbers from existing Parts + Lessons
  const availablePartNumbers = useMemo(() => {
    const set = new Set<number>();
    parts.forEach((p) => set.add(p.partNumber));
    sortedLessons.forEach((l) => set.add(l.partNumber));
    set.add(suggestedSlot.partNumber);
    return Array.from(set).sort((a, b) => a - b);
  }, [parts, sortedLessons, suggestedSlot.partNumber]);

  const partTitleMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const p of parts) {
      map.set(p.partNumber, p.title || `Part ${p.partNumber}`);
    }
    return map;
  }, [parts]);

  // Existing Supabase words index for fast duplicate detection
  const existingWordIndex = useMemo(() => {
    const map = new Map<string, Array<{ partNumber: number; lessonCode: string; word: string }>>();
    for (const lesson of sortedLessons) {
      for (const w of lesson.words) {
        const key = w.word.trim().toLowerCase();
        if (!key) continue;
        const arr = map.get(key) ?? [];
        arr.push({
          partNumber: lesson.partNumber,
          lessonCode: lesson.lessonCode,
          word: w.word,
        });
        map.set(key, arr);
      }
    }
    return map;
  }, [sortedLessons]);

  const parsedInput = useMemo(() => parseWordListInput(wordsInput), [wordsInput]);

  const inputValidationError = useMemo(() => {
    if (!wordsInput.trim()) return null;
    if (parsedInput.invalidEntries.length > 0) {
      return `Invalid English word entry: "${parsedInput.invalidEntries[0]}". Use English letters only.`;
    }
    if (parsedInput.duplicatesInInput.length > 0) {
      return `Duplicate word in your list: "${parsedInput.duplicatesInInput[0]}". Enter 10 distinct words.`;
    }
    if (parsedInput.words.length !== 10) {
      return `Exactly 10 English words are required (currently ${parsedInput.words.length} detected).`;
    }
    return null;
  }, [parsedInput, wordsInput]);

  const canGenerate =
    !generating &&
    parsedInput.words.length === 10 &&
    parsedInput.duplicatesInInput.length === 0 &&
    parsedInput.invalidEntries.length === 0;

  // Duplicate analysis on preview entries
  const previewDuplicates = useMemo(() => {
    const countsInBatch = new Map<string, number>();
    for (const entry of entries) {
      const key = entry.word.trim().toLowerCase();
      if (!key) continue;
      countsInBatch.set(key, (countsInBatch.get(key) ?? 0) + 1);
    }

    const byId = new Map<
      string,
      {
        supabaseMatches: Array<{ partNumber: number; lessonCode: string; word: string }>;
        duplicateInBatch: boolean;
      }
    >();

    let supabaseDuplicateCount = 0;
    let batchDuplicateCount = 0;

    for (const entry of entries) {
      const key = entry.word.trim().toLowerCase();
      const supabaseMatches = key ? existingWordIndex.get(key) ?? [] : [];
      const duplicateInBatch = key ? (countsInBatch.get(key) ?? 0) > 1 : false;
      if (supabaseMatches.length > 0) supabaseDuplicateCount++;
      if (duplicateInBatch) batchDuplicateCount++;
      byId.set(entry.id, { supabaseMatches, duplicateInBatch });
    }

    return { byId, supabaseDuplicateCount, batchDuplicateCount };
  }, [entries, existingWordIndex]);

  const handleGenerate = async () => {
    if (isGeneratingRef.current) return;
    if (!canGenerate) {
      setGenerationError(
        inputValidationError || 'Please enter exactly 10 valid English words before generating.'
      );
      return;
    }

    isGeneratingRef.current = true;
    setGenerating(true);
    setGeneratingPhase('Validating 10 words...');
    const t1 = window.setTimeout(() => setGeneratingPhase('Generating Bangla notes & story...'), 2500);
    const t2 = window.setTimeout(() => setGeneratingPhase('Formatting preview...'), 8000);
    setGenerationError(null);
    setSavedLessonResult(null);
    setAdminApproved(false);

    try {
      const result = await generateBatchVocabularyNotes(parsedInput.items);
      setEntries(result.entries.map(toEditableCard));
      setStory(result.story);
      setBanglaSummary(result.banglaSummary);
      setStoryWordReviewRaw(result.storyWordReviewRaw);
      setLastUsedModel(result.model);
      setTargetPartNumber(suggestedSlot.partNumber);
      setTargetLessonNumber(suggestedSlot.lessonIndexInPart);
      if (!existingLessonId && sortedLessons[0]) {
        setExistingLessonId(sortedLessons[0].id);
      }
      onShowToast(
        'success',
        `Generated ${result.entries.length} vocabulary entries with Story, বাংলা সারাংশ, and Story Word Review.`
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'AI vocabulary generation failed.';
      setGenerationError(message);
      onShowToast('error', message);
    } finally {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      isGeneratingRef.current = false;
      setGenerating(false);
    }
  };

  const handleUpdateEntry = (
    id: string,
    patch: Partial<EditableAiCardState>
  ) => {
    setAdminApproved(false);
    setEntries((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  const handleRegenerateOne = async (entry: EditableAiCardState) => {
    const cleanWord = entry.word.trim();
    if (!cleanWord) {
      onShowToast('warning', 'Enter an English word in this entry before regenerating.');
      return;
    }

    setRegeneratingId(entry.id);
    setGenerationError(null);
    setAdminApproved(false);

    try {
      const result = await regenerateSingleVocabularyNote({
        word: cleanWord,
        partOfSpeech: entry.partOfSpeech.trim() || undefined,
        cefrLevel: entry.cefrLevel.trim().toUpperCase() || undefined,
      });
      const updated = toEditableCard(result.entry);
      setEntries((prev) =>
        prev.map((item) => (item.id === entry.id ? { ...updated, id: entry.id } : item))
      );
      setLastUsedModel(result.model);
      onShowToast('success', `Regenerated vocabulary notes for "${updated.word}".`);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to regenerate word.';
      setGenerationError(message);
      onShowToast('error', message);
    } finally {
      setRegeneratingId(null);
    }
  };

  const handleRemoveEntry = (id: string) => {
    setAdminApproved(false);
    setEntries((prev) => prev.filter((item) => item.id !== id));
  };

  const handleAddReplacementWord = async () => {
    const parsed = parseWordListInput(replacementWordInput);
    const spec = parsed.items[0];
    if (!spec?.word || parsed.invalidEntries.length > 0) {
      onShowToast('warning', 'Enter a single valid English word to generate a replacement entry.');
      return;
    }

    setAddingReplacement(true);
    setGenerationError(null);
    setAdminApproved(false);

    try {
      const result = await regenerateSingleVocabularyNote(spec);
      setEntries((prev) => [...prev, toEditableCard(result.entry)]);
      setReplacementWordInput('');
      setLastUsedModel(result.model);
      onShowToast('success', `Added generated notes for "${result.entry.word}".`);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to generate replacement word.';
      setGenerationError(message);
      onShowToast('error', message);
    } finally {
      setAddingReplacement(false);
    }
  };

  const entryValidationIssues = useMemo(() => {
    const issues: string[] = [];
    entries.forEach((entry, idx) => {
      if (!entry.word.trim()) issues.push(`Entry #${idx + 1} is missing an English word.`);
      if (!entry.banglaMeaning.trim())
        issues.push(`Entry #${idx + 1} (${entry.word || 'untitled'}) is missing Bangla meaning.`);
      if (!entry.exampleSentence.trim())
        issues.push(`Entry #${idx + 1} (${entry.word || 'untitled'}) is missing an English example.`);
    });
    return issues;
  }, [entries]);

  const buildPreviewVocabWords = (startNumber = 1): VocabWord[] =>
    entries.map((entry, idx) => ({
      id: entry.id,
      sourceNumber: startNumber + idx,
      wordOrder: idx + 1,
      word: entry.word.trim(),
      partOfSpeech: entry.partOfSpeech.trim() || undefined,
      cefrLevel: entry.cefrLevel.trim().toUpperCase() || undefined,
      banglaMeaning: entry.banglaMeaning.trim(),
      exampleSentence: entry.exampleSentence.trim(),
      banglaTranslation: entry.banglaTranslation.trim(),
      synonyms: parseTermMeaningList(entry.synonymsInput),
      antonyms: parseTermMeaningList(entry.antonymsInput),
      isFavorite: false,
      revisionStatus: 'new',
      reviewCount: 0,
      correctCount: 0,
      incorrectCount: 0,
      difficultCount: 0,
    }));

  const selectedExistingLesson = sortedLessons.find((l) => l.id === existingLessonId) ?? null;

  const handleSaveApproved = async () => {
    if (isSavingRef.current) return;
    if (!adminApproved || entries.length === 0 || entryValidationIssues.length > 0) {
      return;
    }

    if (destinationMode === 'existing-lesson' && !existingLessonId) {
      onShowToast('warning', 'Select an existing destination lesson first.');
      return;
    }

    const destination: AiSaveDestination =
      destinationMode === 'existing-lesson'
        ? {
            mode: 'existing-lesson',
            lessonId: existingLessonId,
          }
        : {
            mode: 'new-lesson',
            partNumber: targetPartNumber,
            lessonNumber: targetLessonNumber,
            lessonsPerPart,
            wordsPerLesson,
            title:
              newLessonTitle.trim() ||
              `Lesson ${formatLessonCode(targetPartNumber, targetLessonNumber)}`,
          };

    const wordsToSave = buildPreviewVocabWords();
    const supplement: AiLessonSupplement = {
      story: story.trim(),
      banglaSummary: banglaSummary.trim(),
      storyWordReviewRaw: storyWordReviewRaw.trim(),
      storyWordReview: parseStoryWordReview(storyWordReviewRaw),
    };

    isSavingRef.current = true;
    setSaving(true);
    try {
      const saved = await onSaveApprovedWords(destination, wordsToSave, supplement);
      setSavedLessonResult(saved);
      setAdminApproved(false);
    } finally {
      isSavingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Step 1: Word Input & Generation Panel */}
      <section className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-blue-700 dark:text-blue-400">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Admin AI Workflow</span>
            </div>
            <h2 className="mt-1 font-display font-bold text-xl text-slate-900 dark:text-slate-100">
              AI Vocabulary Generator
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
              Paste exactly 10 English words (one per line, optionally with part of speech and CEFR
              level such as &ldquo;aged adj. B1&rdquo;). AI will generate Bangla meanings, examples,
              synonyms, antonyms, story, বাংলা সারাংশ, and Story Word Review for your review before
              saving.
            </p>
          </div>

          <div className="text-right font-mono-num text-xs text-slate-500 dark:text-slate-400">
            <span
              className={
                parsedInput.words.length === 10 && !inputValidationError
                  ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                  : 'font-semibold text-slate-700 dark:text-slate-200'
              }
            >
              {parsedInput.words.length} / 10
            </span>{' '}
            words detected
          </div>
        </div>

        <div>
          <label
            htmlFor="ai-vocab-words-input"
            className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2"
          >
            Enter 10 English Words
          </label>
          <textarea
            id="ai-vocab-words-input"
            rows={6}
            value={wordsInput}
            onChange={(e) => {
              setWordsInput(e.target.value);
              if (generationError) setGenerationError(null);
            }}
            placeholder={'aged adj. B1\nagency n. B2\nagenda n. B2\nagent n. B1\naggressive adj. B2\nago adv. A1\nagree v. A1\nagreement n. B1\nah exclam. A2\nahead adv. B1'}
            className="w-full p-3.5 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-700"
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>
              Tip: Plain words, numbered lists (&ldquo;1. Resilient&rdquo;), and word + POS + CEFR
              lines (&ldquo;aged adj. B1&rdquo;) are all supported.
            </span>
            {wordsInput.trim() && (
              <button
                type="button"
                onClick={() => {
                  setWordsInput('');
                  setGenerationError(null);
                }}
                className="text-slate-600 dark:text-slate-300 hover:underline font-medium"
              >
                Clear Input
              </button>
            )}
          </div>
        </div>

        {/* Input Validation Alert */}
        {inputValidationError && (
          <div className="rounded-lg bg-amber-50/90 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-900/60 px-4 py-3 flex items-start gap-2.5 text-xs sm:text-sm text-amber-800 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{inputValidationError}</span>
          </div>
        )}

        {/* Server / API Error Banner */}
        {generationError && (
          <div className="rounded-lg bg-rose-50/90 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-900/60 px-4 py-3 flex items-start gap-2.5 text-xs sm:text-sm text-rose-800 dark:text-rose-200">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{generationError}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {lastUsedModel ? (
              <span>
                Last generated via server-side Gemini ({lastUsedModel})
              </span>
            ) : (
              <span>Generated notes stay in preview until you explicitly approve and save.</span>
            )}
          </div>

          <button
            type="button"
            disabled={!canGenerate}
            onClick={() => void handleGenerate()}
            className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[44px] rounded-lg text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap transition-colors"
          >
            {generating ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4" />
            )}
            <span>{generating ? generatingPhase : 'Generate Vocabulary Notes'}</span>
          </button>
        </div>
      </section>

      {/* Post-Save Confirmation Banner */}
      {savedLessonResult && (
        <section className="rounded-xl bg-emerald-50/80 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-900/60 p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <h3 className="font-display font-semibold text-sm sm:text-base text-emerald-950 dark:text-emerald-100">
                Saved {savedLessonResult.savedCount} Approved Words to Part{' '}
                {savedLessonResult.partNumber} · Lesson {savedLessonResult.lessonCode}
              </h3>
              <p className="text-xs text-emerald-800 dark:text-emerald-300 mt-0.5">
                All words are now live in Supabase and immediately visible in the Vocabulary
                Library.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {onBrowsePartsLessons && (
              <button
                type="button"
                onClick={onBrowsePartsLessons}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg text-xs font-medium bg-white dark:bg-[#111827] border border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 hover:bg-emerald-100/60 dark:hover:bg-emerald-950/50 whitespace-nowrap transition-colors"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Parts &amp; Lessons</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenLesson(savedLessonResult.lessonId)}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg text-xs font-semibold bg-emerald-700 text-white hover:bg-emerald-800 whitespace-nowrap transition-colors"
            >
              <span>Open Lesson {savedLessonResult.lessonCode}</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </section>
      )}

      {/* Step 2: Preview, Duplicate Detection & Inline Editing */}
      {entries.length > 0 && (
        <section className="space-y-4">
          <div className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="font-display font-bold text-lg text-slate-900 dark:text-slate-100">
                Review &amp; Edit Generated Entries ({entries.length})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Inspect every entry, edit any field directly, regenerate individual words, or remove
                unwanted rows before saving.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs">
              {previewDuplicates.supabaseDuplicateCount > 0 ? (
                <span className="inline-flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    {previewDuplicates.supabaseDuplicateCount} duplicate(s) already exist in
                    Supabase
                  </span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>No duplicates found against Supabase vocabulary</span>
                </span>
              )}
            </div>
          </div>

          {previewDuplicates.batchDuplicateCount > 0 && (
            <div className="rounded-lg bg-amber-50/90 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-900/60 px-4 py-3 flex items-start gap-2.5 text-xs sm:text-sm text-amber-800 dark:text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Two or more preview entries currently share the same word. Edit or remove duplicate
                entries before saving.
              </span>
            </div>
          )}

          {/* Editable Preview Cards */}
          <div className="space-y-4">
            {entries.map((entry, idx) => {
              const dupInfo = previewDuplicates.byId.get(entry.id);
              const hasSupabaseDup = (dupInfo?.supabaseMatches.length ?? 0) > 0;
              const isRegeneratingThis = regeneratingId === entry.id;

              return (
                <article
                  key={entry.id}
                  className={`rounded-xl bg-white dark:bg-[#111827] border p-5 space-y-4 ${
                    hasSupabaseDup || dupInfo?.duplicateInBatch
                      ? 'border-amber-300 dark:border-amber-800/80'
                      : 'border-stone-200/90 dark:border-slate-800'
                  }`}
                >
                  {/* Card Top Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-stone-200/80 dark:border-slate-800">
                    <div className="flex flex-wrap items-center gap-2.5 text-xs">
                      <span className="font-mono-num font-bold text-blue-700 dark:text-blue-400">
                        Word #{idx + 1}
                      </span>
                      {hasSupabaseDup && (
                        <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-300">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            Already in{' '}
                            {dupInfo!.supabaseMatches
                              .map((m) => `Lesson ${m.lessonCode}`)
                              .slice(0, 3)
                              .join(', ')}
                          </span>
                        </span>
                      )}
                      {dupInfo?.duplicateInBatch && (
                        <span className="inline-flex items-center gap-1 font-medium text-rose-700 dark:text-rose-300">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>Duplicate in current preview list</span>
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isRegeneratingThis || generating || saving}
                        onClick={() => void handleRegenerateOne(entry)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-[36px] rounded-lg text-xs font-medium bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-blue-600 hover:text-blue-700 dark:hover:text-blue-300 disabled:opacity-50 whitespace-nowrap transition-colors"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${isRegeneratingThis ? 'animate-spin' : ''}`}
                        />
                        <span>{isRegeneratingThis ? 'Regenerating...' : 'Regenerate Word'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isRegeneratingThis || saving}
                        onClick={() => handleRemoveEntry(entry.id)}
                        aria-label={`Remove ${entry.word || `entry ${idx + 1}`}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[44px] sm:min-h-[36px] rounded-lg text-xs font-medium border border-stone-200/90 dark:border-slate-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-50 whitespace-nowrap transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    </div>
                  </div>

                  {/* Editable Fields Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
                    <div className="sm:col-span-5">
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                        Word
                      </label>
                      <input
                        type="text"
                        value={entry.word}
                        onChange={(e) => handleUpdateEntry(entry.id, { word: e.target.value })}
                        className="w-full px-3 py-2 min-h-[44px] sm:min-h-0 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </div>

                    <div className="sm:col-span-4">
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                        Part of Speech
                      </label>
                      <input
                        type="text"
                        value={entry.partOfSpeech}
                        onChange={(e) =>
                          handleUpdateEntry(entry.id, { partOfSpeech: e.target.value })
                        }
                        placeholder="adjective"
                        className="w-full px-3 py-2 min-h-[44px] sm:min-h-0 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </div>

                    <div className="sm:col-span-3">
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                        CEFR Level
                      </label>
                      <select
                        value={entry.cefrLevel}
                        onChange={(e) => handleUpdateEntry(entry.id, { cefrLevel: e.target.value })}
                        className="w-full px-3 py-2 min-h-[44px] sm:min-h-0 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm font-mono-num text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700"
                      >
                        <option value="A1">A1</option>
                        <option value="A2">A2</option>
                        <option value="B1">B1</option>
                        <option value="B2">B2</option>
                        <option value="C1">C1</option>
                        <option value="C2">C2</option>
                      </select>
                    </div>

                    <div className="sm:col-span-12">
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                        Meaning in simple Bangla
                      </label>
                      <input
                        type="text"
                        value={entry.banglaMeaning}
                        onChange={(e) =>
                          handleUpdateEntry(entry.id, { banglaMeaning: e.target.value })
                        }
                        className="w-full px-3 py-2 min-h-[44px] sm:min-h-0 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </div>

                    <div className="sm:col-span-6">
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                        Natural English Example
                      </label>
                      <textarea
                        rows={2}
                        value={entry.exampleSentence}
                        onChange={(e) =>
                          handleUpdateEntry(entry.id, { exampleSentence: e.target.value })
                        }
                        className="w-full px-3 py-2 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </div>

                    <div className="sm:col-span-6">
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                        Natural Bangla Translation
                      </label>
                      <textarea
                        rows={2}
                        value={entry.banglaTranslation}
                        onChange={(e) =>
                          handleUpdateEntry(entry.id, { banglaTranslation: e.target.value })
                        }
                        className="w-full px-3 py-2 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </div>

                    <div className="sm:col-span-6">
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                        Synonyms with Bangla meanings (3–5)
                      </label>
                      <input
                        type="text"
                        value={entry.synonymsInput}
                        onChange={(e) =>
                          handleUpdateEntry(entry.id, { synonymsInput: e.target.value })
                        }
                        placeholder="Term (বাংলা অর্থ), Term 2 (বাংলা অর্থ)"
                        className="w-full px-3 py-2 min-h-[44px] sm:min-h-0 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </div>

                    <div className="sm:col-span-6">
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                        Antonyms with Bangla meanings (2–4)
                      </label>
                      <input
                        type="text"
                        value={entry.antonymsInput}
                        onChange={(e) =>
                          handleUpdateEntry(entry.id, { antonymsInput: e.target.value })
                        }
                        placeholder="Term (বাংলা অর্থ), Term 2 (বাংলা অর্থ)"
                        className="w-full px-3 py-2 min-h-[44px] sm:min-h-0 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Add / Generate Replacement Word if under 10 entries */}
          {entries.length < 10 && (
            <div className="rounded-xl bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-slate-600 dark:text-slate-300">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  Add Replacement Word
                </span>{' '}
                ({entries.length} / 10 entries in preview)
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={replacementWordInput}
                  onChange={(e) => setReplacementWordInput(e.target.value)}
                  placeholder="Enter replacement English word..."
                  className="px-3 py-2 min-h-[40px] rounded-lg bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
                <button
                  type="button"
                  disabled={addingReplacement || !replacementWordInput.trim()}
                  onClick={() => void handleAddReplacementWord()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg text-xs font-semibold bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap transition-colors"
                >
                  {addingReplacement ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Plus className="w-3.5 h-3.5" />
                  )}
                  <span>{addingReplacement ? 'Generating...' : 'Generate & Add'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Story, Bangla Summary & Story Word Review Preview/Edit */}
          <section className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-5 sm:p-6 space-y-4">
            <div>
              <h3 className="font-display font-bold text-lg text-slate-900 dark:text-slate-100">
                Story, বাংলা সারাংশ &amp; Story Word Review
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Review or edit all three story sections before approving and saving to Supabase.
              </p>
            </div>

            <div>
              <label
                htmlFor="ai-generated-story"
                className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
              >
                English Story (using generated vocabulary)
              </label>
              <textarea
                id="ai-generated-story"
                rows={4}
                value={story}
                onChange={(e) => {
                  setAdminApproved(false);
                  setStory(e.target.value);
                }}
                className="w-full px-3 py-2.5 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>

            <div>
              <label
                htmlFor="ai-generated-bangla-summary"
                className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
              >
                বাংলা সারাংশ (Bangla Story Summary)
              </label>
              <textarea
                id="ai-generated-bangla-summary"
                rows={3}
                value={banglaSummary}
                onChange={(e) => {
                  setAdminApproved(false);
                  setBanglaSummary(e.target.value);
                }}
                className="w-full px-3 py-2.5 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>

            <div>
              <label
                htmlFor="ai-generated-word-review"
                className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
              >
                Story Word Review
              </label>
              <textarea
                id="ai-generated-word-review"
                rows={6}
                value={storyWordReviewRaw}
                onChange={(e) => {
                  setAdminApproved(false);
                  setStoryWordReviewRaw(e.target.value);
                }}
                className="w-full px-3 py-2.5 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-700 font-mono"
              />
            </div>
          </section>

          {/* Step 3: Destination Selection & Explicit Admin Approval */}
          <section className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display font-bold text-lg text-slate-900 dark:text-slate-100">
                  Destination Part &amp; Lesson Approval
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Choose whether to create a new lesson or append to an existing lesson in Supabase.
                </p>
              </div>

              <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#F1F0EB] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setDestinationMode('new-lesson')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    destinationMode === 'new-lesson'
                      ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span>New Lesson</span>
                </button>
                <button
                  type="button"
                  disabled={sortedLessons.length === 0}
                  onClick={() => setDestinationMode('existing-lesson')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${
                    destinationMode === 'existing-lesson'
                      ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Existing Lesson</span>
                </button>
              </div>
            </div>

            {destinationMode === 'new-lesson' ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Destination Part
                  </label>
                  <div className="flex gap-2">
                    <select
                      value={
                        availablePartNumbers.includes(targetPartNumber)
                          ? String(targetPartNumber)
                          : 'custom'
                      }
                      onChange={(e) => {
                        if (e.target.value !== 'custom') {
                          setTargetPartNumber(Number(e.target.value));
                        }
                      }}
                      className="flex-1 px-3 py-2 min-h-[44px] sm:min-h-[42px] rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700"
                    >
                      {availablePartNumbers.map((num) => (
                        <option key={num} value={num}>
                          Part {num}
                          {partTitleMap.get(num) && partTitleMap.get(num) !== `Part ${num}`
                            ? ` — ${partTitleMap.get(num)}`
                            : ''}
                        </option>
                      ))}
                      <option value="custom">Custom Part #</option>
                    </select>
                    <input
                      type="number"
                      min={1}
                      aria-label="Part number"
                      value={targetPartNumber}
                      onChange={(e) =>
                        setTargetPartNumber(Math.max(1, parseInt(e.target.value || '1', 10)))
                      }
                      className="w-20 px-2.5 py-2 min-h-[44px] sm:min-h-[42px] rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm font-mono-num text-center focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Lesson Number (Code {formatLessonCode(targetPartNumber, targetLessonNumber)})
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={targetLessonNumber}
                    onChange={(e) =>
                      setTargetLessonNumber(Math.max(1, parseInt(e.target.value || '1', 10)))
                    }
                    className="w-full px-3 py-2 min-h-[44px] sm:min-h-[42px] rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm font-mono-num text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Lesson Title (optional)
                  </label>
                  <input
                    type="text"
                    value={newLessonTitle}
                    onChange={(e) => setNewLessonTitle(e.target.value)}
                    placeholder={`Lesson ${formatLessonCode(targetPartNumber, targetLessonNumber)}`}
                    className="w-full px-3 py-2 min-h-[44px] sm:min-h-[42px] rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  Select Existing Destination Lesson (new words append cleanly after existing words)
                </label>
                <select
                  value={existingLessonId}
                  onChange={(e) => setExistingLessonId(e.target.value)}
                  className="w-full px-3 py-2.5 min-h-[44px] sm:min-h-[42px] rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700"
                >
                  {sortedLessons.map((l) => (
                    <option key={l.id} value={l.id}>
                      Part {l.partNumber} · Lesson {l.lessonCode}
                      {l.title && l.title !== `Lesson ${l.lessonCode}` ? ` — ${l.title}` : ''} (
                      {l.words.length} existing words)
                    </option>
                  ))}
                </select>
                {selectedExistingLesson && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Approved words will be inserted starting at word_order{' '}
                    <span className="font-mono-num font-semibold">
                      {selectedExistingLesson.words.length + 1}
                    </span>
                    . Existing words and stories in Lesson {selectedExistingLesson.lessonCode} stay
                    untouched.
                  </p>
                )}
              </div>
            )}

            {entryValidationIssues.length > 0 && (
              <div className="rounded-lg bg-rose-50/90 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-900/60 px-4 py-3 text-xs text-rose-800 dark:text-rose-200">
                {entryValidationIssues[0]}
              </div>
            )}

            <div className="pt-4 border-t border-stone-200/80 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <label className="inline-flex items-start gap-2.5 text-xs sm:text-sm text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={adminApproved}
                  onChange={(e) => setAdminApproved(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded accent-blue-700 shrink-0"
                />
                <span>
                  I have reviewed all {entries.length} generated vocabulary entries above and
                  approve saving them to Supabase.
                </span>
              </label>

              <button
                type="button"
                disabled={
                  !adminApproved ||
                  saving ||
                  entries.length === 0 ||
                  entryValidationIssues.length > 0
                }
                onClick={() => void handleSaveApproved()}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-lg text-sm font-semibold bg-emerald-700 text-white hover:bg-emerald-800 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap transition-colors shrink-0"
              >
                {saving ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                <span>
                  {saving ? 'Saving to Supabase...' : `Approve & Save ${entries.length} Words`}
                </span>
              </button>
            </div>
          </section>
        </section>
      )}
    </div>
  );
};
