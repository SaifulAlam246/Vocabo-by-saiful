import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Edit3,
  Eye,
  FolderPlus,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  SentenceDifficulty,
  SentencePracticeType,
  SentenceStructure,
  SentenceStructureCategory,
  SentenceStructureExample,
  SentenceStructureExercise,
  SentenceStructureSetupStatus,
} from '../types/sentenceStructures';
import { generateSentenceStructureWithAi } from '../services/aiSentenceService';
import { ConfirmModal } from './ConfirmModal';

interface AdminSentenceStructuresManagerProps {
  categories: SentenceStructureCategory[];
  structures: SentenceStructure[];
  tablesMissing: boolean;
  setupStatus: SentenceStructureSetupStatus | null;
  onVerifySetup: () => Promise<SentenceStructureSetupStatus | null>;
  onSeedStarterData: () => Promise<void>;
  onSaveCategory: (input: {
    id?: string;
    slug?: string;
    name: string;
    banglaName: string;
    description: string;
    displayOrder: number;
    isPublished?: boolean;
  }) => Promise<void>;
  onDeleteCategory: (categoryId: string) => Promise<void>;
  onSaveStructure: (structure: SentenceStructure) => Promise<void>;
  onDeleteStructure: (structureId: string) => Promise<void>;
  onShowToast: (type: 'success' | 'error' | 'info' | 'warning', message: string) => void;
}

const ADMIN_STRUCTURES_PER_PAGE = 25;

function makeTempId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function createEmptyExamples(): SentenceStructureExample[] {
  return Array.from({ length: 5 }, (_, idx) => ({
    id: makeTempId(`ex_${idx + 1}`),
    english: '',
    bangla: '',
    exampleOrder: idx + 1,
  }));
}

function createEmptyExercises(): SentenceStructureExercise[] {
  const types: SentencePracticeType[] = [
    'bn-to-en',
    'fill-blank',
    'sentence-completion',
    'make-your-own',
  ];
  return types.map((practiceType, idx) => ({
    id: makeTempId(`exe_${idx + 1}`),
    practiceType,
    promptEnglish: '',
    promptBangla: '',
    hintBangla: '',
    expectedAnswer: '',
    acceptedAnswers: [],
    explanationBangla: '',
    exerciseOrder: idx + 1,
  }));
}

export const AdminSentenceStructuresManager: React.FC<
  AdminSentenceStructuresManagerProps
> = ({
  categories,
  structures,
  tablesMissing,
  setupStatus,
  onVerifySetup,
  onSeedStarterData,
  onSaveCategory,
  onDeleteCategory,
  onSaveStructure,
  onDeleteStructure,
  onShowToast,
}) => {
  const [busy, setBusy] = useState(false);
  const [subTab, setSubTab] = useState<'structures' | 'categories'>('structures');

  useEffect(() => {
    if (!setupStatus) {
      void onVerifySetup();
    }
  }, [setupStatus, onVerifySetup]);

  const sortedCategories = useMemo(
    () => [...categories].sort((a, b) => a.displayOrder - b.displayOrder),
    [categories]
  );

  const categoryMap = useMemo(() => {
    const map = new Map<string, SentenceStructureCategory>();
    for (const c of categories) map.set(c.id, c);
    return map;
  }, [categories]);

  const sortedStructures = useMemo(
    () => [...structures].sort((a, b) => a.structureNumber - b.structureNumber),
    [structures]
  );

  // --- Filter & Pagination ---
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [catFilter, setCatFilter] = useState<string>('all');
  const [diffFilter, setDiffFilter] = useState<SentenceDifficulty | 'all'>('all');
  const [page, setPage] = useState(1);

  const filteredStructures = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return sortedStructures.filter((s) => {
      if (catFilter !== 'all' && s.categoryId !== catFilter) return false;
      if (diffFilter !== 'all' && s.difficulty !== diffFilter) return false;
      if (q) {
        const hit =
          s.title.toLowerCase().includes(q) ||
          s.banglaMeaning.toLowerCase().includes(q) ||
          s.formula.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [sortedStructures, catFilter, diffFilter, deferredQuery]);

  const totalPages = Math.max(
    1,
    Math.ceil(filteredStructures.length / ADMIN_STRUCTURES_PER_PAGE)
  );
  const safePage = Math.min(page, totalPages);
  const pagedStructures = filteredStructures.slice(
    (safePage - 1) * ADMIN_STRUCTURES_PER_PAGE,
    safePage * ADMIN_STRUCTURES_PER_PAGE
  );

  // --- Category Form State ---
  const [catFormOpen, setCatFormOpen] = useState(false);
  const [editingCatId, setEditingCatId] = useState<string | undefined>(undefined);
  const [catName, setCatName] = useState('');
  const [catBanglaName, setCatBanglaName] = useState('');
  const [catSlug, setCatSlug] = useState('');
  const [catDesc, setCatDesc] = useState('');
  const [catOrder, setCatOrder] = useState(1);
  const [catPublished, setCatPublished] = useState(true);
  const [catToDelete, setCatToDelete] = useState<SentenceStructureCategory | null>(null);

  // --- Structure Preview / Edit Modal State ---
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingStructure, setEditingStructure] = useState<SentenceStructure | null>(null);
  const [isAiPreview, setIsAiPreview] = useState(false);
  const [previewEditMode, setPreviewEditMode] = useState(false);
  const [aiPreviewModel, setAiPreviewModel] = useState<string>('');
  const [structureToDelete, setStructureToDelete] = useState<SentenceStructure | null>(null);

  // --- AI Generator Bar State ---
  const [aiPatternInput, setAiPatternInput] = useState('');
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiGeneratingPhase, setAiGeneratingPhase] = useState('Generating full pattern...');
  const [aiError, setAiError] = useState<string | null>(null);
  const [lastAiPattern, setLastAiPattern] = useState('');
  const isAiGeneratingRef = useRef(false);
  const isSavingRef = useRef(false);

  const openNewCategoryForm = () => {
    const nextOrder = sortedCategories.reduce(
      (max, c) => Math.max(max, c.displayOrder),
      0
    ) + 1;
    setEditingCatId(undefined);
    setCatName('');
    setCatBanglaName('');
    setCatSlug('');
    setCatDesc('');
    setCatOrder(nextOrder);
    setCatPublished(true);
    setCatFormOpen(true);
  };

  const openEditCategoryForm = (cat: SentenceStructureCategory) => {
    setEditingCatId(cat.id);
    setCatName(cat.name);
    setCatBanglaName(cat.banglaName);
    setCatSlug(cat.slug);
    setCatDesc(cat.description);
    setCatOrder(cat.displayOrder);
    setCatPublished(cat.isPublished);
    setCatFormOpen(true);
  };

  const handleSubmitCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catName.trim()) {
      onShowToast('error', 'Category name is required.');
      return;
    }
    setBusy(true);
    try {
      await onSaveCategory({
        id: editingCatId,
        slug: catSlug,
        name: catName,
        banglaName: catBanglaName,
        description: catDesc,
        displayOrder: catOrder,
        isPublished: catPublished,
      });
      setCatFormOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const openEditStructureEditor = (s: SentenceStructure) => {
    setEditingStructure({
      ...s,
      examples:
        s.examples.length > 0
          ? s.examples.map((ex) => ({ ...ex }))
          : createEmptyExamples(),
      commonMistakes: s.commonMistakes.map((m) => ({ ...m })),
      exercises:
        s.exercises.length > 0
          ? s.exercises.map((ex) => ({ ...ex, acceptedAnswers: [...ex.acceptedAnswers] }))
          : createEmptyExercises(),
    });
    setIsAiPreview(false);
    setPreviewEditMode(true);
    setAiPreviewModel('');
    setEditorOpen(true);
  };

  const handleGenerateStructureWithAi = async (patternOverride?: string) => {
    if (isAiGeneratingRef.current) return;
    const patternToGenerate = (patternOverride ?? aiPatternInput).trim();
    if (!patternToGenerate) {
      setAiError('Enter a sentence structure pattern first (e.g., I am going to + V1).');
      return;
    }
    if (sortedCategories.length === 0) {
      onShowToast('warning', 'Create or seed at least one category before generating.');
      return;
    }

    isAiGeneratingRef.current = true;
    setAiError(null);
    setAiGenerating(true);
    setAiGeneratingPhase('Generating full pattern...');
    const phaseTimer = window.setTimeout(
      () => setAiGeneratingPhase('Building examples & exercises...'),
      2500
    );
    try {
      const nextNum =
        sortedStructures.reduce((max, s) => Math.max(max, s.structureNumber), 0) + 1;
      const result = await generateSentenceStructureWithAi(
        patternToGenerate,
        sortedCategories,
        nextNum
      );
      setLastAiPattern(patternToGenerate);
      setEditingStructure(result.draft);
      setIsAiPreview(true);
      setPreviewEditMode(false);
      setAiPreviewModel(result.model);
      setEditorOpen(true);
      onShowToast(
        'info',
        `Generated preview for "${result.draft.title}" (${result.matchedCategoryName}). Review and approve to save.`
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to generate sentence structure with AI.';
      setAiError(msg);
      onShowToast('error', msg);
    } finally {
      window.clearTimeout(phaseTimer);
      isAiGeneratingRef.current = false;
      setAiGenerating(false);
    }
  };

  const handleDiscardAiPreview = () => {
    setEditorOpen(false);
    setEditingStructure(null);
    setIsAiPreview(false);
    setAiPreviewModel('');
    onShowToast('info', 'Generated preview discarded without saving.');
  };

  const handleSubmitStructure = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStructure || isSavingRef.current) return;
    if (!editingStructure.title.trim()) {
      onShowToast('error', 'Structure pattern title is required.');
      return;
    }
    if (!editingStructure.categoryId) {
      onShowToast('error', 'Please select a category.');
      return;
    }

    isSavingRef.current = true;
    setBusy(true);
    try {
      await onSaveStructure(editingStructure);
      setEditorOpen(false);
      setEditingStructure(null);
      setIsAiPreview(false);
      setAiPreviewModel('');
      if (isAiPreview) {
        setAiPatternInput('');
      }
    } finally {
      isSavingRef.current = false;
      setBusy(false);
    }
  };

  const handleSeedStarter = async () => {
    setBusy(true);
    try {
      await onSeedStarterData();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Database Status & Setup Banner */}
      <section className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Database className="w-5 h-5 text-blue-700 dark:text-blue-400" />
            <div>
              <h2 className="font-display font-semibold text-base text-slate-900 dark:text-slate-100">
                Sentence Structures Management (Target: 300 Structures)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {setupStatus
                  ? setupStatus.summary
                  : tablesMissing
                    ? 'Sentence Structures tables need to be created in Supabase.'
                    : `${sortedCategories.length} categories · ${sortedStructures.length} structures loaded.`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void onVerifySetup()}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg text-xs font-semibold border border-stone-200/90 dark:border-slate-700 hover:bg-[#F7F7F4] dark:hover:bg-slate-800 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Check Tables</span>
            </button>

            {!tablesMissing && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSeedStarter()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Seed 14 Categories &amp; Starter Patterns</span>
              </button>
            )}
          </div>
        </div>

        {(tablesMissing || (setupStatus && !setupStatus.ready)) && (
          <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 p-4 text-xs sm:text-sm text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              Run{' '}
              <code className="font-mono bg-amber-100 dark:bg-amber-900/60 px-1.5 py-0.5 rounded">
                supabase/migrations/003_sentence_structures_schema.sql
              </code>{' '}
              in your Supabase SQL Editor to enable persistent database storage and RLS
              for Sentence Structures. Until then, learners see the built-in starter set.
            </div>
          </div>
        )}
      </section>

      {/* Sub-Tabs: Structures vs Categories */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#EAE9E2] dark:bg-slate-800/80 rounded-xl w-fit">
          <button
            type="button"
            onClick={() => setSubTab('structures')}
            className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors ${
              subTab === 'structures'
                ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Structures ({sortedStructures.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('categories')}
            className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors ${
              subTab === 'categories'
                ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Categories ({sortedCategories.length})
          </button>
        </div>

        {subTab === 'categories' && (
          <button
            type="button"
            onClick={openNewCategoryForm}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg text-xs font-semibold bg-blue-700 text-white hover:bg-blue-800 transition-colors"
          >
            <FolderPlus className="w-4 h-4" />
            <span>Add Category</span>
          </button>
        )}
      </div>

      {/* SUB-TAB 1: MANAGE STRUCTURES */}
      {subTab === 'structures' && (
        <div className="space-y-4">
          {/* AI Sentence Structure Generator (Pattern-only input -> Editable Preview -> Approval) */}
          <section
            aria-label="AI Sentence Structure Generator"
            className="rounded-xl bg-gradient-to-r from-white to-[#F4F7FC] dark:from-[#111827] dark:to-[#0F172A] border border-blue-200/85 dark:border-blue-900/60 p-5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0" />
                <h3 className="font-display font-semibold text-sm sm:text-base text-slate-900 dark:text-slate-100">
                  Add New Sentence Structure with AI
                </h3>
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Pattern only → Full AI Preview → Approve &amp; Save
              </span>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-400">
              Enter only the sentence structure pattern (for example,{' '}
              <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                I am going to + V1
              </span>
              ). AI automatically generates Bangla meaning, explanation, formula, usage rules, category, difficulty, 5 examples, 3+ mistakes, and 4 interactive exercises.
            </p>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                value={aiPatternInput}
                disabled={aiGenerating}
                onChange={(e) => {
                  setAiPatternInput(e.target.value);
                  if (aiError) setAiError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleGenerateStructureWithAi();
                  }
                }}
                placeholder='Enter pattern only, e.g. "I am going to + V1"'
                aria-label="Sentence structure pattern for AI generation"
                className="flex-1 px-3.5 py-2.5 min-h-[44px] rounded-xl bg-white dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-700 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
              <button
                type="button"
                disabled={aiGenerating || !aiPatternInput.trim()}
                onClick={() => void handleGenerateStructureWithAi()}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl text-xs sm:text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 transition-colors shrink-0 whitespace-nowrap"
              >
                {aiGenerating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{aiGeneratingPhase}</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    <span>Generate with AI</span>
                  </>
                )}
              </button>
            </div>

            {aiError && (
              <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">
                {aiError}
              </p>
            )}
          </section>

          <section className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-4 grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-6 relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Search structure pattern or Bangla meaning..."
                className="w-full pl-9 pr-3 py-2 min-h-[44px] sm:min-h-[40px] rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>

            <div className="sm:col-span-4">
              <select
                value={catFilter}
                onChange={(e) => {
                  setCatFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter structures by category"
                className="w-full px-3 py-2 min-h-[44px] sm:min-h-[40px] rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-700"
              >
                <option value="all">All Categories</option>
                {sortedCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <select
                value={diffFilter}
                onChange={(e) => {
                  setDiffFilter(e.target.value as SentenceDifficulty | 'all');
                  setPage(1);
                }}
                aria-label="Filter structures by difficulty"
                className="w-full px-3 py-2 min-h-[44px] sm:min-h-[40px] rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-700"
              >
                <option value="all">All Levels</option>
                <option value="beginner">Beginner</option>
                <option value="intermediate">Intermediate</option>
                <option value="advanced">Advanced</option>
              </select>
            </div>
          </section>

          <section className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 overflow-hidden">
            {pagedStructures.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No sentence structures match your current filter.
              </div>
            ) : (
              <div className="divide-y divide-stone-200/80 dark:divide-slate-800">
                {pagedStructures.map((s) => {
                  const cat = categoryMap.get(s.categoryId);
                  return (
                    <div
                      key={s.id}
                      className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                          <span className="font-mono-num font-semibold text-blue-700 dark:text-blue-400">
                            #{String(s.structureNumber).padStart(2, '0')}
                          </span>
                          <span>·</span>
                          <span>{cat?.name || 'Uncategorized'}</span>
                          <span>·</span>
                          <span className="capitalize">{s.difficulty}</span>
                          <span>·</span>
                          <span>
                            {s.examples.length} examples · {s.exercises.length} exercises
                          </span>
                          {!s.isPublished && (
                            <>
                              <span>·</span>
                              <span className="text-amber-600 font-semibold">Draft</span>
                            </>
                          )}
                        </div>
                        <div className="font-display font-semibold text-base text-slate-900 dark:text-slate-100">
                          {s.title}
                        </div>
                        <div className="text-sm text-slate-600 dark:text-slate-400">
                          {s.banglaMeaning}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditStructureEditor(s)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[44px] sm:min-h-[34px] rounded-lg text-xs font-medium border border-stone-200/90 dark:border-slate-700 hover:bg-[#F7F7F4] dark:hover:bg-slate-800"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setStructureToDelete(s)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[44px] sm:min-h-[34px] rounded-lg text-xs font-medium border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {totalPages > 1 && (
              <div className="p-3 border-t border-stone-200/80 dark:border-slate-800 flex items-center justify-between text-xs">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 min-h-[44px] sm:min-h-[34px] rounded-lg border border-stone-200/90 dark:border-slate-700 disabled:opacity-40"
                >
                  Previous
                </button>
                <span className="font-mono-num text-slate-500">
                  Page {safePage} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="px-3 py-1.5 min-h-[44px] sm:min-h-[34px] rounded-lg border border-stone-200/90 dark:border-slate-700 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            )}
          </section>
        </div>
      )}

      {/* SUB-TAB 2: MANAGE CATEGORIES */}
      {subTab === 'categories' && (
        <div className="space-y-4">
          {catFormOpen && (
            <form
              onSubmit={handleSubmitCategory}
              className="rounded-xl bg-white dark:bg-[#111827] border border-blue-200 dark:border-blue-900/60 p-5 space-y-4"
            >
              <h3 className="font-display font-semibold text-base text-slate-900 dark:text-slate-100">
                {editingCatId ? 'Edit Category' : 'Add Sentence Structure Category'}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Category Name (English)
                  </label>
                  <input
                    type="text"
                    required
                    value={catName}
                    onChange={(e) => setCatName(e.target.value)}
                    placeholder="e.g. Wants and Needs"
                    className="w-full px-3 py-2 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Bangla Title
                  </label>
                  <input
                    type="text"
                    value={catBanglaName}
                    onChange={(e) => setCatBanglaName(e.target.value)}
                    placeholder="e.g. ইচ্ছা ও প্রয়োজন"
                    className="w-full px-3 py-2 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Display Order
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={catOrder}
                    onChange={(e) => setCatOrder(Math.max(1, parseInt(e.target.value || '1', 10)))}
                    className="w-full px-3 py-2 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    URL Slug (optional)
                  </label>
                  <input
                    type="text"
                    value={catSlug}
                    onChange={(e) => setCatSlug(e.target.value)}
                    placeholder="auto-generated if blank"
                    className="w-full px-3 py-2 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Description
                  </label>
                  <input
                    type="text"
                    value={catDesc}
                    onChange={(e) => setCatDesc(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-sm"
                  />
                </div>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={catPublished}
                  onChange={(e) => setCatPublished(e.target.checked)}
                />
                <span>Published to learners</span>
              </label>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCatFormOpen(false)}
                  className="px-4 py-2 rounded-lg text-xs font-medium border border-stone-200/90 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{busy ? 'Saving...' : 'Save Category'}</span>
                </button>
              </div>
            </form>
          )}

          <div className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 divide-y divide-stone-200/80 dark:divide-slate-800">
            {sortedCategories.map((cat) => {
              const count = sortedStructures.filter((s) => s.categoryId === cat.id).length;
              return (
                <div
                  key={cat.id}
                  className="p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono-num text-xs font-semibold text-blue-700 dark:text-blue-400">
                        #{cat.displayOrder}
                      </span>
                      <span className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">
                        {cat.name}
                      </span>
                      {cat.banglaName && (
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          ({cat.banglaName})
                        </span>
                      )}
                      <span className="text-xs font-mono-num text-slate-400">
                        · {count} structures
                      </span>
                    </div>
                    {cat.description && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {cat.description}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openEditCategoryForm(cat)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium border border-stone-200/90 dark:border-slate-700"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCatToDelete(cat)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* STRUCTURE ADD / EDIT MODAL */}
      {editorOpen && editingStructure && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] overflow-y-auto p-4 sm:p-6 flex justify-center items-start"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSubmitStructure}
            className="w-full max-w-4xl rounded-2xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 shadow-2xl p-5 sm:p-7 space-y-6 my-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200/80 dark:border-slate-800 pb-4">
              <div>
                <h3 className="font-display font-bold text-xl text-slate-900 dark:text-slate-100">
                  {isAiPreview
                    ? `AI Preview: ${editingStructure.title || 'Generated Structure'}`
                    : `Edit Structure #${editingStructure.structureNumber}`}
                </h3>
                {isAiPreview && (
                  <p className="text-xs text-blue-700 dark:text-blue-400 mt-0.5">
                    Not saved to Supabase yet{aiPreviewModel ? ` · Generated with ${aiPreviewModel}` : ''}. Review everything below, regenerate, discard, or approve &amp; save.
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {isAiPreview && (
                  <>
                    <button
                      type="button"
                      onClick={() => setPreviewEditMode((prev) => !prev)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-[36px] rounded-lg text-xs font-semibold border border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-[#F7F7F4] dark:hover:bg-slate-800"
                    >
                      {previewEditMode ? (
                        <>
                          <Eye className="w-3.5 h-3.5" />
                          <span>Preview Mode</span>
                        </>
                      ) : (
                        <>
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Edit Optional Fields</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={aiGenerating || busy}
                      onClick={() =>
                        void handleGenerateStructureWithAi(
                          lastAiPattern || editingStructure.title
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-[36px] rounded-lg text-xs font-semibold border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40 disabled:opacity-50"
                    >
                      {aiGenerating ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="w-3.5 h-3.5" />
                      )}
                      <span>{aiGenerating ? 'Regenerating...' : 'Regenerate'}</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() =>
                    isAiPreview ? handleDiscardAiPreview() : setEditorOpen(false)
                  }
                  className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[44px] sm:min-h-[36px] rounded-lg text-xs font-medium border border-stone-200/90 dark:border-slate-700 hover:bg-[#F7F7F4] dark:hover:bg-slate-800"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>{isAiPreview ? 'Discard' : 'Close'}</span>
                </button>
              </div>
            </div>

            {isAiPreview && !previewEditMode ? (
              /* Structured AI Read-Through Preview (no manual editing required) */
              <div className="space-y-5">
                <div className="rounded-xl bg-[#FAFAF7] dark:bg-[#0B1120] border border-stone-200/85 dark:border-slate-800 p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <span className="font-mono-num font-semibold text-blue-700 dark:text-blue-400">
                      Structure #{String(editingStructure.structureNumber).padStart(2, '0')}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{categoryMap.get(editingStructure.categoryId)?.name || 'Category'}</span>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize">{editingStructure.difficulty}</span>
                  </div>
                  <div className="font-display font-bold text-xl sm:text-2xl text-slate-900 dark:text-slate-100">
                    {editingStructure.title}
                  </div>
                  <div className="text-base font-semibold text-blue-800 dark:text-blue-300">
                    {editingStructure.banglaMeaning}
                  </div>
                  <div className="rounded-lg bg-white dark:bg-[#111827] border border-stone-200/80 dark:border-slate-800 px-3.5 py-2.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Formula
                    </div>
                    <p className="font-mono text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                      {editingStructure.formula}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-stone-200/70 dark:border-slate-800 text-sm">
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                        Bangla Explanation
                      </div>
                      <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                        {editingStructure.explanationBangla}
                      </p>
                    </div>
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                        Usage Rules
                      </div>
                      <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                        {editingStructure.usageNote}
                      </p>
                    </div>
                  </div>
                </div>

                {/* 5 Examples Preview */}
                <div className="space-y-2">
                  <h4 className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">
                    Practical Examples ({editingStructure.examples.length})
                  </h4>
                  <div className="rounded-xl bg-[#FAFAF7] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 divide-y divide-stone-200/75 dark:divide-slate-800">
                    {editingStructure.examples.map((ex, idx) => (
                      <div key={ex.id || idx} className="p-3 text-sm space-y-0.5">
                        <p className="font-medium text-slate-900 dark:text-slate-100">
                          {idx + 1}. {ex.english}
                        </p>
                        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 pl-4">
                          {ex.bangla}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Common Mistakes Preview */}
                <div className="space-y-2">
                  <h4 className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">
                    Common Mistakes ({editingStructure.commonMistakes.length})
                  </h4>
                  <div className="space-y-2">
                    {editingStructure.commonMistakes.map((m, idx) => (
                      <div
                        key={m.id || idx}
                        className="rounded-xl bg-[#FAFAF7] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 p-3 text-xs sm:text-sm space-y-1.5"
                      >
                        <div className="flex flex-wrap gap-x-4 gap-y-1">
                          <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-400">
                            <XCircle className="w-3.5 h-3.5 shrink-0" />
                            <span className="line-through">{m.incorrect}</span>
                          </span>
                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>{m.correct}</span>
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400">
                          {m.explanationBangla}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* 4 Practice Exercises Preview */}
                <div className="space-y-2">
                  <h4 className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">
                    Interactive Practice Exercises ({editingStructure.exercises.length})
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {editingStructure.exercises.map((exe, idx) => (
                      <div
                        key={exe.id || idx}
                        className="rounded-xl bg-[#FAFAF7] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 p-3 text-xs space-y-1"
                      >
                        <div className="font-semibold uppercase tracking-wider text-[10px] text-blue-700 dark:text-blue-400">
                          {idx + 1}. {exe.practiceType}
                        </div>
                        {exe.promptEnglish && (
                          <p className="font-medium text-slate-900 dark:text-slate-100">
                            {exe.promptEnglish}
                          </p>
                        )}
                        {exe.promptBangla && (
                          <p className="text-slate-600 dark:text-slate-300">
                            {exe.promptBangla}
                          </p>
                        )}
                        <p className="text-emerald-700 dark:text-emerald-400 font-medium pt-0.5">
                          Answer: {exe.expectedAnswer}
                        </p>
                        {exe.acceptedAnswers.length > 0 && (
                          <p className="text-slate-500 dark:text-slate-400">
                            Also accepts: {exe.acceptedAnswers.join(' | ')}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
            <>
            {/* Core Fields (Editable for saved structures or optional tweaks in AI preview) */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium mb-1">Number</label>
                <input
                  type="number"
                  min={1}
                  value={editingStructure.structureNumber}
                  onChange={(e) =>
                    setEditingStructure({
                      ...editingStructure,
                      structureNumber: Math.max(1, parseInt(e.target.value || '1', 10)),
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-sm font-mono-num"
                />
              </div>

              <div className="sm:col-span-6">
                <label className="block text-xs font-medium mb-1">Category</label>
                <select
                  value={editingStructure.categoryId}
                  onChange={(e) =>
                    setEditingStructure({ ...editingStructure, categoryId: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-sm"
                >
                  {sortedCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-4">
                <label className="block text-xs font-medium mb-1">Difficulty</label>
                <select
                  value={editingStructure.difficulty}
                  onChange={(e) =>
                    setEditingStructure({
                      ...editingStructure,
                      difficulty: e.target.value as SentenceDifficulty,
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-sm"
                >
                  <option value="beginner">Beginner</option>
                  <option value="intermediate">Intermediate</option>
                  <option value="advanced">Advanced</option>
                </select>
              </div>

              <div className="sm:col-span-6">
                <label className="block text-xs font-medium mb-1">
                  Structure Pattern Title
                </label>
                <input
                  type="text"
                  required
                  value={editingStructure.title}
                  onChange={(e) =>
                    setEditingStructure({ ...editingStructure, title: e.target.value })
                  }
                  placeholder="e.g. I want to + V1"
                  className="w-full px-3 py-2 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-sm"
                />
              </div>

              <div className="sm:col-span-6">
                <label className="block text-xs font-medium mb-1">Bangla Meaning</label>
                <input
                  type="text"
                  value={editingStructure.banglaMeaning}
                  onChange={(e) =>
                    setEditingStructure({
                      ...editingStructure,
                      banglaMeaning: e.target.value,
                    })
                  }
                  placeholder="e.g. আমি ... করতে চাই।"
                  className="w-full px-3 py-2 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-sm"
                />
              </div>

              <div className="sm:col-span-12">
                <label className="block text-xs font-medium mb-1">Formula</label>
                <input
                  type="text"
                  value={editingStructure.formula}
                  onChange={(e) =>
                    setEditingStructure({ ...editingStructure, formula: e.target.value })
                  }
                  placeholder="e.g. Subject + want to + V1 + Object."
                  className="w-full px-3 py-2 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-sm font-mono"
                />
              </div>

              <div className="sm:col-span-6">
                <label className="block text-xs font-medium mb-1">
                  Explanation (Simple Bangla)
                </label>
                <textarea
                  rows={3}
                  value={editingStructure.explanationBangla}
                  onChange={(e) =>
                    setEditingStructure({
                      ...editingStructure,
                      explanationBangla: e.target.value,
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-sm"
                />
              </div>

              <div className="sm:col-span-6">
                <label className="block text-xs font-medium mb-1">Usage Note</label>
                <textarea
                  rows={3}
                  value={editingStructure.usageNote}
                  onChange={(e) =>
                    setEditingStructure({ ...editingStructure, usageNote: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-sm"
                />
              </div>
            </div>

            {/* Examples Editor */}
            <div className="space-y-3 pt-2 border-t border-stone-200/80 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <h4 className="font-display font-semibold text-sm">
                  Practical Examples ({editingStructure.examples.length})
                </h4>
                <button
                  type="button"
                  onClick={() =>
                    setEditingStructure({
                      ...editingStructure,
                      examples: [
                        ...editingStructure.examples,
                        {
                          id: makeTempId('ex'),
                          english: '',
                          bangla: '',
                          exampleOrder: editingStructure.examples.length + 1,
                        },
                      ],
                    })
                  }
                  className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline"
                >
                  + Add Example
                </button>
              </div>
              <div className="space-y-2.5">
                {editingStructure.examples.map((ex, idx) => (
                  <div
                    key={ex.id || idx}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center"
                  >
                    <input
                      type="text"
                      value={ex.english}
                      onChange={(e) => {
                        const next = [...editingStructure.examples];
                        next[idx] = { ...next[idx], english: e.target.value };
                        setEditingStructure({ ...editingStructure, examples: next });
                      }}
                      placeholder={`Example ${idx + 1} (English)`}
                      className="sm:col-span-6 px-3 py-2 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-xs sm:text-sm"
                    />
                    <input
                      type="text"
                      value={ex.bangla}
                      onChange={(e) => {
                        const next = [...editingStructure.examples];
                        next[idx] = { ...next[idx], bangla: e.target.value };
                        setEditingStructure({ ...editingStructure, examples: next });
                      }}
                      placeholder={`Bangla translation ${idx + 1}`}
                      className="sm:col-span-5 px-3 py-2 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-xs sm:text-sm"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setEditingStructure({
                          ...editingStructure,
                          examples: editingStructure.examples.filter((_, i) => i !== idx),
                        })
                      }
                      aria-label={`Remove example ${idx + 1}`}
                      className="sm:col-span-1 inline-flex items-center justify-center p-2 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Common Mistakes Editor */}
            <div className="space-y-3 pt-2 border-t border-stone-200/80 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <h4 className="font-display font-semibold text-sm">
                  Common Mistakes ({editingStructure.commonMistakes.length})
                </h4>
                <button
                  type="button"
                  onClick={() =>
                    setEditingStructure({
                      ...editingStructure,
                      commonMistakes: [
                        ...editingStructure.commonMistakes,
                        {
                          id: makeTempId('mis'),
                          incorrect: '',
                          correct: '',
                          explanationBangla: '',
                        },
                      ],
                    })
                  }
                  className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline"
                >
                  + Add Mistake
                </button>
              </div>
              <div className="space-y-3">
                {editingStructure.commonMistakes.map((m, idx) => (
                  <div
                    key={m.id || idx}
                    className="rounded-xl bg-[#FAFAF7] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 p-3 grid grid-cols-1 sm:grid-cols-12 gap-2"
                  >
                    <input
                      type="text"
                      value={m.incorrect}
                      onChange={(e) => {
                        const next = [...editingStructure.commonMistakes];
                        next[idx] = { ...next[idx], incorrect: e.target.value };
                        setEditingStructure({ ...editingStructure, commonMistakes: next });
                      }}
                      placeholder="Incorrect sentence"
                      className="sm:col-span-5 px-3 py-1.5 rounded-lg bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 text-xs"
                    />
                    <input
                      type="text"
                      value={m.correct}
                      onChange={(e) => {
                        const next = [...editingStructure.commonMistakes];
                        next[idx] = { ...next[idx], correct: e.target.value };
                        setEditingStructure({ ...editingStructure, commonMistakes: next });
                      }}
                      placeholder="Corrected sentence"
                      className="sm:col-span-6 px-3 py-1.5 rounded-lg bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setEditingStructure({
                          ...editingStructure,
                          commonMistakes: editingStructure.commonMistakes.filter(
                            (_, i) => i !== idx
                          ),
                        })
                      }
                      aria-label={`Remove mistake ${idx + 1}`}
                      className="sm:col-span-1 inline-flex items-center justify-center p-1.5 text-rose-500"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                    <input
                      type="text"
                      value={m.explanationBangla}
                      onChange={(e) => {
                        const next = [...editingStructure.commonMistakes];
                        next[idx] = { ...next[idx], explanationBangla: e.target.value };
                        setEditingStructure({ ...editingStructure, commonMistakes: next });
                      }}
                      placeholder="Bangla explanation of the mistake"
                      className="sm:col-span-12 px-3 py-1.5 rounded-lg bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 text-xs"
                    />
                  </div>
                ))}
              </div>
            </div>

            {/* Exercises Editor */}
            <div className="space-y-3 pt-2 border-t border-stone-200/80 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <h4 className="font-display font-semibold text-sm">
                  Practice Exercises ({editingStructure.exercises.length})
                </h4>
                <button
                  type="button"
                  onClick={() =>
                    setEditingStructure({
                      ...editingStructure,
                      exercises: [
                        ...editingStructure.exercises,
                        {
                          id: makeTempId('exe'),
                          practiceType: 'bn-to-en',
                          promptEnglish: '',
                          promptBangla: '',
                          hintBangla: '',
                          expectedAnswer: '',
                          acceptedAnswers: [],
                          explanationBangla: '',
                          exerciseOrder: editingStructure.exercises.length + 1,
                        },
                      ],
                    })
                  }
                  className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline"
                >
                  + Add Exercise
                </button>
              </div>
              <div className="space-y-3">
                {editingStructure.exercises.map((exe, idx) => (
                  <div
                    key={exe.id || idx}
                    className="rounded-xl bg-[#FAFAF7] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 p-3 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <select
                        value={exe.practiceType}
                        onChange={(e) => {
                          const next = [...editingStructure.exercises];
                          next[idx] = {
                            ...next[idx],
                            practiceType: e.target.value as SentencePracticeType,
                          };
                          setEditingStructure({ ...editingStructure, exercises: next });
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 text-xs font-medium"
                      >
                        <option value="bn-to-en">Bangla to English</option>
                        <option value="fill-blank">Fill in the Blanks</option>
                        <option value="sentence-completion">Sentence Completion</option>
                        <option value="make-your-own">Make Your Own Sentence</option>
                      </select>
                      <button
                        type="button"
                        onClick={() =>
                          setEditingStructure({
                            ...editingStructure,
                            exercises: editingStructure.exercises.filter((_, i) => i !== idx),
                          })
                        }
                        className="text-xs text-rose-500 hover:underline"
                      >
                        Remove
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={exe.promptEnglish}
                        onChange={(e) => {
                          const next = [...editingStructure.exercises];
                          next[idx] = { ...next[idx], promptEnglish: e.target.value };
                          setEditingStructure({ ...editingStructure, exercises: next });
                        }}
                        placeholder="English instruction / blank sentence"
                        className="px-3 py-1.5 rounded-lg bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 text-xs"
                      />
                      <input
                        type="text"
                        value={exe.promptBangla}
                        onChange={(e) => {
                          const next = [...editingStructure.exercises];
                          next[idx] = { ...next[idx], promptBangla: e.target.value };
                          setEditingStructure({ ...editingStructure, exercises: next });
                        }}
                        placeholder="Bangla prompt"
                        className="px-3 py-1.5 rounded-lg bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 text-xs"
                      />
                      <input
                        type="text"
                        value={exe.expectedAnswer}
                        onChange={(e) => {
                          const next = [...editingStructure.exercises];
                          next[idx] = { ...next[idx], expectedAnswer: e.target.value };
                          setEditingStructure({ ...editingStructure, exercises: next });
                        }}
                        placeholder="Expected / Model answer"
                        className="px-3 py-1.5 rounded-lg bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 text-xs"
                      />
                      <input
                        type="text"
                        value={exe.acceptedAnswers.join(' | ')}
                        onChange={(e) => {
                          const next = [...editingStructure.exercises];
                          next[idx] = {
                            ...next[idx],
                            acceptedAnswers: e.target.value
                              .split('|')
                              .map((s) => s.trim())
                              .filter(Boolean),
                          };
                          setEditingStructure({ ...editingStructure, exercises: next });
                        }}
                        placeholder="Accepted alternatives (separate with |)"
                        className="px-3 py-1.5 rounded-lg bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 text-xs"
                      />
                      <input
                        type="text"
                        value={exe.hintBangla}
                        onChange={(e) => {
                          const next = [...editingStructure.exercises];
                          next[idx] = { ...next[idx], hintBangla: e.target.value };
                          setEditingStructure({ ...editingStructure, exercises: next });
                        }}
                        placeholder="Hint in Bangla (optional)"
                        className="px-3 py-1.5 rounded-lg bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 text-xs"
                      />
                      <input
                        type="text"
                        value={exe.explanationBangla}
                        onChange={(e) => {
                          const next = [...editingStructure.exercises];
                          next[idx] = { ...next[idx], explanationBangla: e.target.value };
                          setEditingStructure({ ...editingStructure, exercises: next });
                        }}
                        placeholder="Bangla mistake explanation"
                        className="px-3 py-1.5 rounded-lg bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 text-xs"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
            </>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-stone-200/80 dark:border-slate-800">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={editingStructure.isPublished}
                  onChange={(e) =>
                    setEditingStructure({
                      ...editingStructure,
                      isPublished: e.target.checked,
                    })
                  }
                />
                <span>Published to learners</span>
              </label>

              <div className="flex flex-wrap items-center gap-2">
                {isAiPreview && (
                  <button
                    type="button"
                    disabled={aiGenerating || busy}
                    onClick={() =>
                      void handleGenerateStructureWithAi(
                        lastAiPattern || editingStructure.title
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] sm:min-h-[40px] rounded-lg text-xs font-semibold border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40 disabled:opacity-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Regenerate</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    isAiPreview ? handleDiscardAiPreview() : setEditorOpen(false)
                  }
                  className="px-4 py-2 min-h-[44px] sm:min-h-[40px] rounded-lg text-xs font-medium border border-stone-200/90 dark:border-slate-700"
                >
                  {isAiPreview ? 'Reject / Discard' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={busy || aiGenerating}
                  className="inline-flex items-center gap-1.5 px-5 py-2 min-h-[44px] sm:min-h-[40px] rounded-lg text-xs font-semibold bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {busy
                      ? 'Saving...'
                      : isAiPreview
                        ? 'Approve & Save to Supabase'
                        : 'Save Structure'}
                  </span>
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Confirm Delete Category */}
      <ConfirmModal
        open={Boolean(catToDelete)}
        title={`Delete Category "${catToDelete?.name}"?`}
        description="Deleting this category will also remove all sentence structures inside it. This action cannot be undone."
        confirmLabel="Delete Category"
        destructive
        onCancel={() => setCatToDelete(null)}
        onConfirm={() => {
          const target = catToDelete;
          setCatToDelete(null);
          if (target) {
            setBusy(true);
            void onDeleteCategory(target.id).finally(() => setBusy(false));
          }
        }}
      />

      {/* Confirm Delete Structure */}
      <ConfirmModal
        open={Boolean(structureToDelete)}
        title={`Delete Structure "${structureToDelete?.title}"?`}
        description="This permanently deletes the structure, its examples, and its practice exercises."
        confirmLabel="Delete Structure"
        destructive
        onCancel={() => setStructureToDelete(null)}
        onConfirm={() => {
          const target = structureToDelete;
          setStructureToDelete(null);
          if (target) {
            setBusy(true);
            void onDeleteStructure(target.id).finally(() => setBusy(false));
          }
        }}
      />
    </div>
  );
};
