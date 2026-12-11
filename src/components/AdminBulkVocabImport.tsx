import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  FileUp,
  Layers,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { ConfirmModal } from './ConfirmModal';
import { extractCaughtErrorMessage } from '../utils/apiResponse';
import {
  extractOxfordEntriesFromPdfFile,
  type PdfExtractionResult,
} from '../utils/oxfordPdfExtractor';
import {
  auditExtractedAgainstExistingAndSelectTestSample,
  type MissingTestSelectionAudit,
} from '../utils/missingTestSelector';
import { generateTestVocabPdfBytes } from '../utils/testPdfGenerator';
import {
  controlBulkImportJob,
  createAndUploadBulkImportJob,
  fetchBulkImportJobSnapshot,
  fetchBulkImportJobs,
  fetchExistingVocabularySignaturesReadOnly,
  processNextBulkImportBatch,
  type BulkImportFailedItemPreview,
  type BulkImportJobSnapshot,
  type BulkImportJobStatus,
  type VerifiedLibrarySummary,
} from '../services/bulkImportService';

interface AdminBulkVocabImportProps {
  lessonsPerPart: number;
  wordsPerLesson?: number;
  onRefreshFromSupabase: () => Promise<void>;
  onOpenLesson?: (lessonId: string) => void;
  onShowToast: (type: 'success' | 'error' | 'info' | 'warning', message: string) => void;
}

const STATUS_STYLES: Record<
  BulkImportJobStatus,
  { label: string; className: string }
> = {
  uploading: {
    label: 'Preparing Upload',
    className:
      'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700',
  },
  running: {
    label: 'Running',
    className:
      'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900',
  },
  paused: {
    label: 'Paused',
    className:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900',
  },
  completed: {
    label: 'Completed',
    className:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900',
  },
  cancelled: {
    label: 'Cancelled',
    className:
      'bg-stone-100 text-stone-700 border-stone-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  },
  failed: {
    label: 'Attention Needed',
    className:
      'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900',
  },
};

function makeWorkerToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `ui_${crypto.randomUUID()}`;
  }
  return `ui_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return rem > 0 ? `${m}m ${rem}s` : `${m}m`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return remM > 0 ? `${h}h ${remM}m` : `${h}h`;
}

function getRemainingCooldownSeconds(cooldownUntil?: string | null): number {
  if (!cooldownUntil) return 0;
  const targetMs = Date.parse(cooldownUntil);
  if (!Number.isFinite(targetMs)) return 0;
  const diffMs = targetMs - Date.now();
  return diffMs > 0 ? Math.max(1, Math.ceil(diffMs / 1000)) : 0;
}

async function waitWithCountdown(
  totalSeconds: number,
  signal: AbortSignal,
  onTick: (remainingSeconds: number) => void
): Promise<void> {
  let remaining = Math.max(1, Math.ceil(totalSeconds));
  while (remaining > 0 && !signal.aborted) {
    onTick(remaining);
    const stepMs = Math.min(1000, remaining * 1000);
    await sleep(stepMs, signal);
    remaining -= 1;
  }
}

export const AdminBulkVocabImport: React.FC<AdminBulkVocabImportProps> = ({
  lessonsPerPart,
  wordsPerLesson = 10,
  onRefreshFromSupabase,
  onOpenLesson,
  onShowToast,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const workerTokenRef = useRef<string>(makeWorkerToken());
  const loopAbortRef = useRef<AbortController | null>(null);
  const loopRunningJobIdRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  const [loadingInitial, setLoadingInitial] = useState(true);
  const [schemaReady, setSchemaReady] = useState(true);
  const [schemaHintFile, setSchemaHintFile] = useState('supabase/migrations/006_bulk_vocab_import.sql');
  const [loadError, setLoadError] = useState<string | null>(null);

  const [extractingPdf, setExtractingPdf] = useState(false);
  const [extraction, setExtraction] = useState<PdfExtractionResult | null>(null);
  const [preAuditing, setPreAuditing] = useState(false);
  const [preAudit, setPreAudit] = useState<MissingTestSelectionAudit | null>(null);
  const [showSelectedPreview, setShowSelectedPreview] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  const [uploadProgress, setUploadProgress] = useState<{
    uploaded: number;
    total: number;
    phase: 'creating' | 'uploading' | 'scanning';
  } | null>(null);
  const [controlBusy, setControlBusy] = useState(false);
  const controlInFlightRef = useRef(false);
  const [cancelModalOpen, setCancelModalOpen] = useState(false);

  const [activeJob, setActiveJob] = useState<BulkImportJobSnapshot | null>(null);
  const [recentFailedItems, setRecentFailedItems] = useState<BulkImportFailedItemPreview[]>([]);
  const [verifiedLibrary, setVerifiedLibrary] = useState<VerifiedLibrarySummary | null>(null);
  const [lastSavedLesson, setLastSavedLesson] = useState<{
    lessonId: string;
    lessonCode: string;
  } | null>(null);
  const [workerActivityMessage, setWorkerActivityMessage] = useState<string | null>(null);
  const [cooldownRemainingSec, setCooldownRemainingSec] = useState<number>(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      loopAbortRef.current?.abort();
    };
  }, []);

  const activeCooldownUntil = activeJob?.cooldownUntil ?? null;
  useEffect(() => {
    const update = () => {
      setCooldownRemainingSec(getRemainingCooldownSeconds(activeCooldownUntil));
    };
    update();
    if (!activeCooldownUntil || getRemainingCooldownSeconds(activeCooldownUntil) <= 0) {
      return;
    }
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [activeCooldownUntil]);

  const loadJobState = useCallback(async () => {
    setLoadError(null);
    try {
      const data = await fetchBulkImportJobs({ activeOnly: true });
      if (!mountedRef.current) return;
      setSchemaReady(data.schemaReady);
      if (data.sqlMigrationFile) setSchemaHintFile(data.sqlMigrationFile);
      setActiveJob(data.activeJob);
      setRecentFailedItems(data.recentFailedItems ?? []);
      if (data.verifiedLibrary) setVerifiedLibrary(data.verifiedLibrary);
    } catch (err) {
      if (!mountedRef.current) return;
      setLoadError(
        extractCaughtErrorMessage(err, 'Unable to load bulk vocabulary import status.')
      );
    } finally {
      if (mountedRef.current) {
        setLoadingInitial(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadJobState();
  }, [loadJobState]);

  // Background batch loop whenever activeJob.status === 'running'
  const activeJobId = activeJob?.id ?? null;
  const activeJobStatus = activeJob?.status ?? null;

  useEffect(() => {
    if (!activeJobId || activeJobStatus !== 'running') {
      return;
    }
    if (loopRunningJobIdRef.current === activeJobId) {
      return;
    }

    const controller = new AbortController();
    loopAbortRef.current = controller;
    loopRunningJobIdRef.current = activeJobId;

    let transientErrors = 0;
    const initialCooldownUntil = activeJob?.cooldownUntil ?? null;

    const runLoop = async () => {
      try {
        const preLoopWait = getRemainingCooldownSeconds(initialCooldownUntil);
        if (preLoopWait > 0) {
          await waitWithCountdown(preLoopWait, controller.signal, (rem) => {
            if (mountedRef.current) {
              setWorkerActivityMessage(
                `Respecting Gemini cooldown window before next batch (${formatCountdown(rem)} remaining)...`
              );
            }
          });
        }

        while (!controller.signal.aborted && mountedRef.current) {
          setWorkerActivityMessage('Generating 10-word batch + story & saving to Supabase...');

          try {
            const resp = await processNextBulkImportBatch(
              activeJobId,
              workerTokenRef.current,
              controller.signal
            );
            transientErrors = 0;

            if (!mountedRef.current || controller.signal.aborted) break;

            setActiveJob(resp.job);
            setRecentFailedItems(resp.recentFailedItems ?? []);
            if (resp.verifiedLibrary) setVerifiedLibrary(resp.verifiedLibrary);
            if (resp.batchSummary) {
              setLastSavedLesson({
                lessonId: resp.batchSummary.lessonId,
                lessonCode: resp.batchSummary.lessonCode,
              });
            }

            if (resp.done || resp.stopped || resp.job.status !== 'running') {
              setWorkerActivityMessage(null);
              if (resp.done) {
                onShowToast(
                  resp.job.failedCount > 0 ? 'warning' : 'success',
                  resp.job.failedCount > 0
                    ? `Bulk import finished with ${resp.job.savedCount} saved word(s) and ${resp.job.failedCount} failed word(s).`
                    : `Bulk import completed! Saved ${resp.job.savedCount} new word(s) to Supabase.`
                );
                void onRefreshFromSupabase();
              } else if (resp.pausedDueToError) {
                const errSummary =
                  resp.retryGuidance ||
                  resp.error ||
                  'Gemini is currently unavailable. Progress was paused safely.';
                onShowToast(
                  resp.quotaExhausted ? 'error' : 'warning',
                  errSummary
                );
                void onRefreshFromSupabase();
              }
              break;
            }

            if (resp.busy) {
              const waitMs = resp.retryAfterMs ?? 2500;
              setWorkerActivityMessage('Waiting for active batch lock to finish...');
              await sleep(waitMs, controller.signal);
              continue;
            }

            if (resp.cooldownActive || resp.rateLimited) {
              const waitSec = Math.max(
                1,
                resp.retryAfterSeconds ??
                  getRemainingCooldownSeconds(resp.cooldownUntil) ??
                  15
              );
              const attemptSuffix = resp.backoffAttempt
                ? ` (backoff attempt ${resp.backoffAttempt}/2)`
                : '';
              const statusPrefix = resp.modelOverloaded
                ? `Gemini temporarily experiencing high demand / overload${attemptSuffix}`
                : resp.errorCategory === 'network_error'
                  ? `Temporary Gemini connection interruption${attemptSuffix}`
                  : `Gemini API rate limit reached${attemptSuffix}`;

              await waitWithCountdown(waitSec, controller.signal, (rem) => {
                if (mountedRef.current) {
                  setWorkerActivityMessage(
                    `${statusPrefix}. Waiting ${formatCountdown(rem)} before automatic retry — saved words are safe.`
                  );
                }
              });
              continue;
            }

            if (resp.skippedAllDuplicates) {
              setWorkerActivityMessage('Skipped duplicate batch; scanning next batch...');
              await sleep(250, controller.signal);
              continue;
            }

            // Polite pacing between batches
            setWorkerActivityMessage('Batch saved! Preparing next 10 words...');
            await sleep(950, controller.signal);
          } catch (err) {
            if (controller.signal.aborted || !mountedRef.current) break;
            transientErrors += 1;
            const msg = extractCaughtErrorMessage(err, 'Batch processing request failed.');

            if (transientErrors <= 3) {
              const backoffSec = Math.min(45, 5 * Math.pow(3, transientErrors - 1));
              await waitWithCountdown(backoffSec, controller.signal, (rem) => {
                if (mountedRef.current) {
                  setWorkerActivityMessage(
                    `Temporary network/server issue (${msg}). Re-syncing safely in ${formatCountdown(rem)} (attempt ${transientErrors}/3)...`
                  );
                }
              });
              if (controller.signal.aborted || !mountedRef.current) break;
              try {
                const snap = await fetchBulkImportJobSnapshot(activeJobId);
                if (!mountedRef.current) break;
                setActiveJob(snap.job);
                setRecentFailedItems(snap.recentFailedItems ?? []);
                if (snap.job.status !== 'running') {
                  setWorkerActivityMessage(null);
                  break;
                }
              } catch {
                // Continue retry budget
              }
              continue;
            }

            setWorkerActivityMessage(null);
            setLoadError(
              `Batch loop stopped safely after repeated server/network errors: ${msg}. All saved words remain intact in Supabase — wait a moment and click Resume to continue.`
            );
            onShowToast('warning', msg);
            break;
          }
        }
      } finally {
        if (loopRunningJobIdRef.current === activeJobId) {
          loopRunningJobIdRef.current = null;
        }
        if (mountedRef.current) {
          setWorkerActivityMessage(null);
        }
      }
    };

    void runLoop();

    return () => {
      controller.abort();
      if (loopRunningJobIdRef.current === activeJobId) {
        loopRunningJobIdRef.current = null;
      }
    };
  }, [activeJobId, activeJobStatus, onRefreshFromSupabase, onShowToast]);

  const handleSelectedFile = async (file: File | null | undefined) => {
    if (!file) return;
    setLoadError(null);
    setPreAudit(null);
    setShowSelectedPreview(false);
    setExtractingPdf(true);
    try {
      const result = await extractOxfordEntriesFromPdfFile(file);
      if (result.entries.length === 0) {
        onShowToast(
          'warning',
          'No vocabulary entries could be extracted from this PDF. Check that it contains selectable Oxford-style text (not scanned images).'
        );
      } else {
        onShowToast(
          'success',
          `Extracted ${result.entries.length.toLocaleString()} unique word(s) (${result.withinPdfDuplicatesRemoved.toLocaleString()} duplicate facet(s) merged) from ${result.pageCount} page(s).`
        );
      }
      setExtraction(result);

      if (result.entries.length > 0) {
        setPreAuditing(true);
        try {
          const existingRows = await fetchExistingVocabularySignaturesReadOnly();
          if (!mountedRef.current) return;
          const audit = auditExtractedAgainstExistingAndSelectTestSample(
            result.entries,
            existingRows,
            30
          );
          setPreAudit(audit);
        } catch (auditErr) {
          if (mountedRef.current) {
            onShowToast(
              'warning',
              extractCaughtErrorMessage(
                auditErr,
                'Could not run read-only Supabase comparison preview right now.'
              )
            );
          }
        } finally {
          if (mountedRef.current) setPreAuditing(false);
        }
      }
    } catch (err) {
      const msg = extractCaughtErrorMessage(err, 'Failed to inspect the selected PDF.');
      setLoadError(msg);
      onShowToast('error', msg);
    } finally {
      setExtractingPdf(false);
    }
  };

  const handleDownload30WordTestPdf = () => {
    if (!preAudit || preAudit.selectedTestEntries.length === 0) return;
    const pdfBytes = generateTestVocabPdfBytes(preAudit.selectedTestEntries, {
      title: 'Saifuls Vocab - Oxford 3000 Missing Words Test Batch',
      subtitle: `${preAudit.selectedTestEntries.length} genuinely missing entries (${preAudit.existingInDbEntries.length} existing in Supabase skipped)`,
    });
    const copy = new Uint8Array(pdfBytes.byteLength);
    copy.set(pdfBytes);
    const blob = new Blob([copy.buffer], { type: 'application/pdf' });
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = 'oxford-3000-test-30-missing.pdf';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
    onShowToast(
      'success',
      `Downloaded ${preAudit.selectedTestEntries.length}-word test PDF (0 existing entries included).`
    );
  };

  const handleStartImport = async () => {
    if (!extraction || extraction.entries.length === 0 || uploadProgress || controlBusy) return;
    setLoadError(null);
    setLastSavedLesson(null);

    try {
      const result = await createAndUploadBulkImportJob({
        fileName: extraction.fileName,
        entries: extraction.entries,
        lessonsPerPart,
        wordsPerLesson,
        autoStart: true,
        onUploadProgress: (p) => setUploadProgress(p),
      });

      setActiveJob(result.job);
      setRecentFailedItems(result.recentFailedItems ?? []);
      if (result.verifiedLibrary) setVerifiedLibrary(result.verifiedLibrary);
      // Free large extracted array from browser memory once stored cleanly in Supabase
      setExtraction(null);
      setPreAudit(null);

      if (result.job.newToImport === 0) {
        onShowToast(
          'info',
          `All ${result.job.existingDuplicates} extracted entries already exist in Supabase. Nothing overwritten.`
        );
      } else {
        onShowToast(
          'success',
          `Queued ${result.job.newToImport.toLocaleString()} new words across ${result.job.totalBatches} batches (${result.job.existingDuplicates.toLocaleString()} existing skipped).`
        );
      }
    } catch (err) {
      const msg = extractCaughtErrorMessage(err, 'Failed to start bulk vocabulary import.');
      setLoadError(msg);
      onShowToast('error', msg);
    } finally {
      setUploadProgress(null);
    }
  };

  const handleJobControl = async (action: 'pause' | 'resume' | 'retry_failed' | 'cancel') => {
    if (!activeJob || controlBusy || controlInFlightRef.current) return;
    controlInFlightRef.current = true;
    setControlBusy(true);
    setLoadError(null);
    try {
      if (action === 'pause' || action === 'cancel') {
        loopAbortRef.current?.abort();
      }
      const res = await controlBulkImportJob(activeJob.id, action);
      setActiveJob(res.job);
      setRecentFailedItems(res.recentFailedItems ?? []);
      if (res.verifiedLibrary) setVerifiedLibrary(res.verifiedLibrary);

      if (action === 'pause') {
        onShowToast('info', 'Bulk import paused. Progress and saved lessons remain stored.');
        void onRefreshFromSupabase();
      } else if (action === 'resume') {
        onShowToast(
          res.alreadyRunning ? 'info' : 'success',
          res.alreadyRunning
            ? 'Bulk import is already running safely.'
            : 'Resuming bulk import from the first incomplete batch.'
        );
      } else if (action === 'retry_failed') {
        onShowToast('info', 'Re-queued failed words while keeping already-saved words intact.');
      } else if (action === 'cancel') {
        onShowToast('warning', 'Bulk import cancelled. Already saved lessons were preserved.');
        void onRefreshFromSupabase();
      }
    } catch (err) {
      const msg = extractCaughtErrorMessage(err, `Failed to ${action} bulk import.`);
      setLoadError(msg);
      onShowToast('error', msg);
    } finally {
      controlInFlightRef.current = false;
      setControlBusy(false);
      setCancelModalOpen(false);
    }
  };

  const isRunning = activeJob?.status === 'running';
  const canStartNew = !isRunning && !uploadProgress && !extractingPdf;
  const statusInfo = activeJob ? STATUS_STYLES[activeJob.status] : null;

  return (
    <div className="space-y-5">
      {/* Header Card */}
      <section className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-blue-700 dark:text-blue-400">
              <FileUp className="w-3.5 h-3.5" />
              <span>Resumable Oxford 3000 Pipeline</span>
            </div>
            <h2 className="mt-1 font-display font-bold text-lg sm:text-xl text-slate-900 dark:text-slate-100">
              Bulk PDF Vocabulary Import
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Upload an Oxford-style vocabulary PDF (~3,000 entries). Existing Supabase words are
              preserved untouched, distinct parts of speech &amp; senses stay separate, and new
              entries are automatically generated and saved in resumable 10-word lessons.
            </p>
          </div>

          <button
            type="button"
            disabled={loadingInitial || controlBusy}
            onClick={() => void loadJobState()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] sm:min-h-[38px] rounded-lg text-xs font-medium bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-[#F1F0EB] dark:hover:bg-slate-800 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingInitial ? 'animate-spin' : ''}`} />
            <span>Sync Job Status</span>
          </button>
        </div>

        {/* Schema Setup Notice if 006_bulk_vocab_import.sql is missing */}
        {!schemaReady && (
          <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30 p-4 space-y-2">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs sm:text-sm text-amber-900 dark:text-amber-200 space-y-1">
                <div className="font-semibold">
                  Database Migration Required Before Bulk Import
                </div>
                <p>
                  Run <code className="font-mono font-semibold">{schemaHintFile}</code> in your
                  Supabase Dashboard &rarr; SQL Editor to create{' '}
                  <code className="font-mono">bulk_import_jobs</code> and{' '}
                  <code className="font-mono">bulk_import_items</code>, then click{' '}
                  <strong>Sync Job Status</strong>.
                </p>
              </div>
            </div>
          </div>
        )}

        {loadError && (
          <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30 p-3.5 flex items-start gap-2.5 text-xs sm:text-sm text-rose-700 dark:text-rose-300">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{loadError}</span>
          </div>
        )}

        {/* PDF Upload Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (canStartNew && schemaReady) setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            if (!canStartNew || !schemaReady) return;
            const dropped = e.dataTransfer.files?.[0];
            void handleSelectedFile(dropped);
          }}
          className={`rounded-xl border-2 border-dashed p-5 sm:p-6 transition-colors ${
            dragActive
              ? 'border-blue-600 bg-blue-50/60 dark:bg-blue-950/25'
              : 'border-stone-300/90 dark:border-slate-700 bg-[#F7F7F4]/70 dark:bg-[#0B1120]/60'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200/80 dark:border-blue-900 flex items-center justify-center shrink-0">
                <FileText className="w-5 h-5 text-blue-700 dark:text-blue-400" />
              </div>
              <div>
                <h3 className="font-display font-semibold text-sm sm:text-base text-slate-900 dark:text-slate-100">
                  Select Oxford 3000 Vocabulary PDF
                </h3>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                  Extracts Word, Part of Speech, CEFR Level, and distinct senses cleanly on your
                  device before uploading.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="application/pdf,.pdf"
                disabled={!canStartNew || !schemaReady}
                onChange={(e) => {
                  const chosen = e.target.files?.[0];
                  e.target.value = '';
                  void handleSelectedFile(chosen);
                }}
                className="hidden"
              />
              <a
                href="/oxford-3000-test-30-missing.pdf"
                download="oxford-3000-test-30-missing.pdf"
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 min-h-[44px] rounded-lg text-xs font-medium bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-[#F1F0EB] dark:hover:bg-slate-800 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>30-Word Sample PDF</span>
              </a>
              <button
                type="button"
                disabled={!canStartNew || !schemaReady}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg text-xs sm:text-sm font-semibold bg-white dark:bg-[#111827] border border-stone-300/90 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-[#F1F0EB] dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
              >
                <FileUp className="w-4 h-4" />
                <span>{extractingPdf ? 'Extracting PDF...' : 'Choose PDF File'}</span>
              </button>
            </div>
          </div>

          {isRunning && (
            <p className="mt-3 text-xs text-blue-700 dark:text-blue-300">
              Pause or cancel the active import below before uploading a different PDF.
            </p>
          )}
        </div>

        {/* Upload Progress Bar */}
        {uploadProgress && (
          <div className="rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/60 p-4 space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-blue-900 dark:text-blue-200">
              <span>
                {uploadProgress.phase === 'creating'
                  ? 'Creating bulk import job...'
                  : uploadProgress.phase === 'uploading'
                    ? 'Uploading extracted entries to Supabase queue...'
                    : 'Checking existing Supabase words for duplicates...'}
              </span>
              <span className="font-mono-num">
                {uploadProgress.uploaded.toLocaleString()} /{' '}
                {uploadProgress.total.toLocaleString()}
              </span>
            </div>
            <div className="h-2 rounded-full bg-blue-200 dark:bg-blue-900 overflow-hidden">
              <div
                className="h-full bg-blue-700 transition-all duration-150"
                style={{
                  width: `${Math.round(
                    (uploadProgress.uploaded / Math.max(1, uploadProgress.total)) * 100
                  )}%`,
                }}
              />
            </div>
          </div>
        )}

        {/* Extraction Preview Before Starting */}
        {extraction && (
          <div className="rounded-xl border border-blue-200/90 dark:border-blue-900/60 bg-blue-50/30 dark:bg-blue-950/15 p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display font-semibold text-base text-slate-900 dark:text-slate-100">
                  Extraction Ready · {extraction.fileName}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Review extracted statistics, download a 30-word missing test PDF, or click{' '}
                  <strong>Start Import</strong> to begin automatic 10-word lesson generation.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={Boolean(uploadProgress)}
                  onClick={() => {
                    setExtraction(null);
                    setPreAudit(null);
                  }}
                  className="px-3.5 py-2 min-h-[44px] sm:min-h-[38px] rounded-lg text-xs font-medium border border-stone-300/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800"
                >
                  Clear
                </button>
                <button
                  type="button"
                  disabled={
                    extraction.entries.length === 0 ||
                    Boolean(uploadProgress) ||
                    isRunning ||
                    !schemaReady
                  }
                  onClick={() => void handleStartImport()}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-lg text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 transition-colors"
                >
                  <Play className="w-4 h-4" />
                  <span>Start Import</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-lg bg-white dark:bg-[#111827] border border-stone-200/80 dark:border-slate-800 p-3">
                <div className="text-slate-500 dark:text-slate-400">Unique Words Extracted</div>
                <div className="mt-1 font-mono-num text-xl font-bold text-blue-700 dark:text-blue-400">
                  {extraction.entries.length.toLocaleString()}
                </div>
              </div>
              <div className="rounded-lg bg-white dark:bg-[#111827] border border-stone-200/80 dark:border-slate-800 p-3">
                <div className="text-slate-500 dark:text-slate-400">PDF Pages Parsed</div>
                <div className="mt-1 font-mono-num text-xl font-bold text-slate-900 dark:text-slate-100">
                  {extraction.pageCount}
                </div>
              </div>
              <div className="rounded-lg bg-white dark:bg-[#111827] border border-stone-200/80 dark:border-slate-800 p-3">
                <div className="text-slate-500 dark:text-slate-400">Merged Multi-POS Words</div>
                <div className="mt-1 font-mono-num text-xl font-bold text-emerald-700 dark:text-emerald-400">
                  {extraction.multiSenseOrPosWordsCount.toLocaleString()}
                </div>
              </div>
              <div className="rounded-lg bg-white dark:bg-[#111827] border border-stone-200/80 dark:border-slate-800 p-3">
                <div className="text-slate-500 dark:text-slate-400">Duplicates Merged</div>
                <div className="mt-1 font-mono-num text-xl font-bold text-slate-700 dark:text-slate-300">
                  {extraction.withinPdfDuplicatesRemoved.toLocaleString()}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-medium text-slate-600 dark:text-slate-400">CEFR Levels:</span>
              {Object.entries(extraction.cefrBreakdown)
                .filter(([, count]) => count > 0)
                .map(([level, count]) => (
                  <span
                    key={level}
                    className="px-2 py-0.5 rounded border border-stone-200/90 dark:border-slate-700 bg-white dark:bg-[#111827] font-mono-num text-slate-700 dark:text-slate-300"
                  >
                    {level}: {count.toLocaleString()}
                  </span>
                ))}
            </div>

            {/* Read-Only Supabase Comparison & 30-Word Test PDF Panel */}
            {preAuditing && (
              <div className="rounded-lg bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 px-3.5 py-2.5 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-600 shrink-0" />
                <span>Inspecting existing Supabase vocabulary_words (read-only)...</span>
              </div>
            )}

            {preAudit && (
              <div className="rounded-xl bg-white dark:bg-[#111827] border border-emerald-200/90 dark:border-emerald-900/60 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                      Read-Only Supabase Comparison Complete
                    </div>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                      Checked {preAudit.totalExtractedCount.toLocaleString()} extracted PDF entries
                      against {preAudit.existingDatabaseRowsCount.toLocaleString()} existing
                      Supabase rows (POS &amp; senses preserved, 0 DB changes).
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {preAudit.selectedTestEntries.length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() => setShowSelectedPreview((v) => !v)}
                          className="px-3 py-2 min-h-[40px] sm:min-h-[36px] rounded-lg text-xs font-medium border border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-[#F7F7F4] dark:hover:bg-slate-800"
                        >
                          {showSelectedPreview
                            ? 'Hide 30-Word List'
                            : `Preview Selected (${preAudit.selectedTestEntries.length})`}
                        </button>
                        <button
                          type="button"
                          onClick={handleDownload30WordTestPdf}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] sm:min-h-[36px] rounded-lg text-xs font-semibold bg-emerald-700 text-white hover:bg-emerald-800 transition-colors"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>
                            Download {preAudit.selectedTestEntries.length}-Word Test PDF
                          </span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3 text-xs">
                  <div className="rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 p-2.5">
                    <div className="text-slate-500 dark:text-slate-400">Existing in Supabase</div>
                    <div className="mt-0.5 font-mono-num text-lg font-bold text-slate-700 dark:text-slate-200">
                      {preAudit.existingInDbEntries.length.toLocaleString()}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 p-2.5">
                    <div className="text-slate-500 dark:text-slate-400">Genuinely Missing</div>
                    <div className="mt-0.5 font-mono-num text-lg font-bold text-blue-700 dark:text-blue-400">
                      {preAudit.missingEntries.length.toLocaleString()}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 p-2.5">
                    <div className="text-slate-500 dark:text-slate-400">Selected for Test PDF</div>
                    <div className="mt-0.5 font-mono-num text-lg font-bold text-emerald-700 dark:text-emerald-400">
                      {preAudit.selectedTestEntries.length.toLocaleString()}
                    </div>
                  </div>
                </div>

                {preAudit.selectedTestEntries.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                    <span className="font-medium">Test PDF Mix:</span>
                    {(['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'Unspecified'] as const)
                      .filter((lvl) => (preAudit.selectedCefrBreakdown[lvl] ?? 0) > 0)
                      .map((lvl) => (
                        <span
                          key={lvl}
                          className="px-2 py-0.5 rounded border border-emerald-200/80 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/30 font-mono-num text-emerald-800 dark:text-emerald-300"
                        >
                          {lvl}: {preAudit.selectedCefrBreakdown[lvl]}
                        </span>
                      ))}
                  </div>
                )}

                {showSelectedPreview && preAudit.selectedTestEntries.length > 0 && (
                  <div className="overflow-x-auto max-h-60 overflow-y-auto rounded-lg border border-stone-200/90 dark:border-slate-800">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#F7F7F4] dark:bg-[#0B1120] text-slate-500 dark:text-slate-400 border-b border-stone-200/80 dark:border-slate-800">
                        <tr>
                          <th className="px-3 py-1.5 font-medium">#</th>
                          <th className="px-3 py-1.5 font-medium">Word</th>
                          <th className="px-3 py-1.5 font-medium">POS</th>
                          <th className="px-3 py-1.5 font-medium">CEFR</th>
                          <th className="px-3 py-1.5 font-medium">Sense</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-200/70 dark:divide-slate-800">
                        {preAudit.selectedTestEntries.map((item, idx) => (
                          <tr key={item.senseKey}>
                            <td className="px-3 py-1.5 font-mono-num text-slate-400">{idx + 1}</td>
                            <td className="px-3 py-1.5 font-semibold text-slate-900 dark:text-slate-100">
                              {item.word}
                            </td>
                            <td className="px-3 py-1.5 text-slate-600 dark:text-slate-300">
                              {item.partOfSpeech || '—'}
                            </td>
                            <td className="px-3 py-1.5 font-mono-num text-slate-600 dark:text-slate-300">
                              {item.cefrLevel || '—'}
                            </td>
                            <td className="px-3 py-1.5 text-slate-500 dark:text-slate-400">
                              {item.senseHint || '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {extraction.entries.length > 0 && (
              <div className="overflow-x-auto rounded-lg border border-stone-200/90 dark:border-slate-800 bg-white dark:bg-[#111827]">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F7F7F4] dark:bg-[#0B1120] text-slate-500 dark:text-slate-400 border-b border-stone-200/80 dark:border-slate-800">
                    <tr>
                      <th className="px-3 py-2 font-medium">#</th>
                      <th className="px-3 py-2 font-medium">Word</th>
                      <th className="px-3 py-2 font-medium">Part of Speech</th>
                      <th className="px-3 py-2 font-medium">CEFR</th>
                      <th className="px-3 py-2 font-medium">Sense / Note</th>
                      <th className="px-3 py-2 font-medium">Page</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200/70 dark:divide-slate-800">
                    {extraction.entries.slice(0, 20).map((entry, idx) => (
                      <tr key={entry.senseKey}>
                        <td className="px-3 py-2 font-mono-num text-slate-400">{idx + 1}</td>
                        <td className="px-3 py-2 font-semibold text-slate-900 dark:text-slate-100">
                          {entry.word}
                        </td>
                        <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                          {entry.partOfSpeech || '—'}
                        </td>
                        <td className="px-3 py-2 font-mono-num text-slate-600 dark:text-slate-300">
                          {entry.cefrLevel || '—'}
                        </td>
                        <td className="px-3 py-2 text-slate-500 dark:text-slate-400">
                          {entry.senseHint || '—'}
                        </td>
                        <td className="px-3 py-2 font-mono-num text-slate-400">
                          {entry.sourcePage ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {extraction.entries.length > 20 && (
                  <div className="px-3 py-2 text-[11px] text-slate-500 dark:text-slate-400 bg-[#F7F7F4]/60 dark:bg-[#0B1120]/60 border-t border-stone-200/80 dark:border-slate-800">
                    Showing first 20 of {extraction.entries.length.toLocaleString()} extracted
                    entries.
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Live Progress Dashboard */}
      {activeJob && (
        <section className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display font-bold text-base sm:text-lg text-slate-900 dark:text-slate-100">
                  Import Progress · {activeJob.fileName || 'Oxford 3000'}
                </h3>
                {statusInfo && (
                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded border text-xs font-semibold ${statusInfo.className}`}
                  >
                    {statusInfo.label}
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono-num">
                Job ID: {activeJob.id.slice(0, 8)} · Batch size: {activeJob.wordsPerLesson} words ·{' '}
                {activeJob.lessonsPerPart} lessons/part
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {lastSavedLesson && onOpenLesson && (
                <button
                  type="button"
                  onClick={() => onOpenLesson(lastSavedLesson.lessonId)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] sm:min-h-[38px] rounded-lg text-xs font-medium bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/70"
                >
                  <span>Open Lesson {lastSavedLesson.lessonCode}</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={() => void onRefreshFromSupabase()}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] sm:min-h-[38px] rounded-lg text-xs font-medium border border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-[#F7F7F4] dark:hover:bg-slate-800"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Refresh Library</span>
              </button>
            </div>
          </div>

          {/* Active worker status strip */}
          {workerActivityMessage && (
            <div className="rounded-lg bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/80 dark:border-blue-900/60 px-3.5 py-2.5 flex items-center gap-2.5 text-xs text-blue-800 dark:text-blue-200">
              <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>{workerActivityMessage}</span>
            </div>
          )}

          {(activeJob.retryGuidance || activeJob.lastError) && (() => {
            const cat = activeJob.pauseReasonCategory;
            const isQuota = cat === 'quota_exhausted';
            const isOverload = cat === 'model_overloaded';
            const isRate = cat === 'rate_limited';
            const title = isQuota
              ? 'API Quota Exhausted — Import Safely Paused'
              : isOverload
                ? 'Temporary High Demand / Model Overload — Import Safely Paused'
                : isRate
                  ? 'Gemini Rate Limit Reached — Import Safely Paused'
                  : cat === 'config_error'
                    ? 'Gemini Configuration Required — Import Safely Paused'
                    : 'Import Notice';
            const containerClass = isQuota || cat === 'config_error'
              ? 'bg-rose-50/80 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900/60 text-rose-800 dark:text-rose-200'
              : 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900/60 text-amber-900 dark:text-amber-200';
            const retryAtLocal = activeJob.cooldownUntil
              ? new Date(activeJob.cooldownUntil).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })
              : null;

            return (
              <div className={`rounded-lg border px-3.5 py-3 flex items-start gap-2.5 text-xs ${containerClass}`}>
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="space-y-1 flex-1">
                  <div className="font-semibold">{title}</div>
                  <p className="leading-relaxed">
                    {activeJob.retryGuidance || activeJob.lastError}
                  </p>
                  {activeJob.cooldownUntil && (
                    <div className="font-mono-num text-[11px] font-medium pt-0.5">
                      {cooldownRemainingSec > 0
                        ? `Recommended wait: retry in ${formatCountdown(cooldownRemainingSec)}${retryAtLocal ? ` (around ${retryAtLocal})` : ''}.`
                        : 'Cooldown complete — click Resume when ready to continue from the first incomplete batch.'}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {/* Overall Percentage Progress Bar */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
              <span>Overall Progress</span>
              <span className="font-mono-num font-bold text-slate-900 dark:text-slate-100">
                {activeJob.progressPercent}% ({activeJob.completedBatches} completed ·{' '}
                {activeJob.pendingBatches} pending · {activeJob.failedBatches} failed of{' '}
                {activeJob.totalBatches} batches)
              </span>
            </div>
            <div className="h-3 rounded-full bg-stone-200/80 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  activeJob.status === 'completed'
                    ? 'bg-emerald-600'
                    : activeJob.status === 'cancelled'
                      ? 'bg-stone-500'
                      : 'bg-blue-700'
                }`}
                style={{ width: `${activeJob.progressPercent}%` }}
              />
            </div>
          </div>

          {/* Live Word & Batch Counters */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 text-xs">
            <div className="rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 p-3">
              <div className="text-slate-500 dark:text-slate-400">Total Extracted Words</div>
              <div className="mt-1 font-mono-num text-xl font-bold text-slate-900 dark:text-slate-100">
                {activeJob.totalExtracted.toLocaleString()}
              </div>
            </div>

            <div className="rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 p-3">
              <div className="text-slate-500 dark:text-slate-400">Existing Duplicates</div>
              <div className="mt-1 font-mono-num text-xl font-bold text-slate-600 dark:text-slate-300">
                {activeJob.existingDuplicates.toLocaleString()}
              </div>
            </div>

            <div className="rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 p-3">
              <div className="text-slate-500 dark:text-slate-400">New Words to Import</div>
              <div className="mt-1 font-mono-num text-xl font-bold text-blue-700 dark:text-blue-400">
                {activeJob.newToImport.toLocaleString()}
              </div>
            </div>

            <div className="rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 p-3">
              <div className="text-slate-500 dark:text-slate-400">Successfully Generated</div>
              <div className="mt-1 font-mono-num text-xl font-bold text-indigo-700 dark:text-indigo-400">
                {activeJob.generatedCount.toLocaleString()}
              </div>
            </div>

            <div className="rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 p-3">
              <div className="text-slate-500 dark:text-slate-400">Successfully Saved</div>
              <div className="mt-1 font-mono-num text-xl font-bold text-emerald-700 dark:text-emerald-400">
                {activeJob.savedCount.toLocaleString()}
              </div>
            </div>

            <div className="rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 p-3">
              <div className="text-slate-500 dark:text-slate-400">Pending Words</div>
              <div className="mt-1 font-mono-num text-xl font-bold text-amber-700 dark:text-amber-400">
                {(activeJob.pendingCount + activeJob.processingCount).toLocaleString()}
              </div>
            </div>

            <div className="rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 p-3">
              <div className="text-slate-500 dark:text-slate-400">Failed Words</div>
              <div className="mt-1 font-mono-num text-xl font-bold text-rose-600 dark:text-rose-400">
                {activeJob.failedCount.toLocaleString()}
              </div>
            </div>

            <div className="rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 p-3">
              <div className="text-slate-500 dark:text-slate-400">Overall Progress %</div>
              <div className="mt-1 font-mono-num text-xl font-bold text-slate-900 dark:text-slate-100">
                {activeJob.progressPercent}%
              </div>
            </div>

            <div className="rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 p-3">
              <div className="text-slate-500 dark:text-slate-400">Completed Batches</div>
              <div className="mt-1 font-mono-num text-xl font-bold text-emerald-700 dark:text-emerald-400">
                {activeJob.completedBatches.toLocaleString()} / {activeJob.totalBatches.toLocaleString()}
              </div>
            </div>

            <div className="rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 p-3">
              <div className="text-slate-500 dark:text-slate-400">Pending Batches</div>
              <div className="mt-1 font-mono-num text-xl font-bold text-amber-700 dark:text-amber-400">
                {activeJob.pendingBatches.toLocaleString()}
              </div>
            </div>

            <div className="rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 p-3">
              <div className="text-slate-500 dark:text-slate-400">Failed Batches</div>
              <div className="mt-1 font-mono-num text-xl font-bold text-rose-600 dark:text-rose-400">
                {activeJob.failedBatches.toLocaleString()}
              </div>
            </div>

            <div className="rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 p-3">
              <div className="text-slate-500 dark:text-slate-400">Current Batch Number</div>
              <div className="mt-1 font-mono-num text-xl font-bold text-slate-900 dark:text-slate-100">
                {activeJob.currentBatch} / {activeJob.totalBatches}
              </div>
            </div>
          </div>

          {/* Job Controls */}
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {activeJob.status === 'running' && (
              <button
                type="button"
                disabled={controlBusy}
                onClick={() => void handleJobControl('pause')}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg text-xs sm:text-sm font-semibold bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50 transition-colors"
              >
                <Pause className="w-4 h-4" />
                <span>Pause</span>
              </button>
            )}

            {(activeJob.status === 'paused' || activeJob.status === 'failed') && (
              <button
                type="button"
                disabled={controlBusy}
                onClick={() => void handleJobControl('resume')}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg text-xs sm:text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 transition-colors"
              >
                <Play className="w-4 h-4" />
                <span>Resume</span>
              </button>
            )}

            {activeJob.failedCount > 0 && activeJob.status !== 'running' && (
              <button
                type="button"
                disabled={controlBusy}
                onClick={() => void handleJobControl('retry_failed')}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg text-xs sm:text-sm font-semibold bg-emerald-700 text-white hover:bg-emerald-800 disabled:opacity-50 transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Retry Failed ({activeJob.failedCount})</span>
              </button>
            )}

            {(activeJob.status === 'running' || activeJob.status === 'paused') && (
              <button
                type="button"
                disabled={controlBusy}
                onClick={() => setCancelModalOpen(true)}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg text-xs sm:text-sm font-semibold border border-rose-300 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50 transition-colors"
              >
                <XCircle className="w-4 h-4" />
                <span>Cancel Import</span>
              </button>
            )}
          </div>

          {/* Verified Supabase Curriculum Totals */}
          {verifiedLibrary && (
            <div className="rounded-lg bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-900/50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-900 dark:text-emerald-200">
              <div className="flex items-center gap-2 font-medium">
                <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                <span>Verified Supabase Database Totals:</span>
              </div>
              <span className="font-mono-num font-semibold">
                {verifiedLibrary.totalParts} Parts · {verifiedLibrary.totalLessons} Lessons ·{' '}
                {verifiedLibrary.totalWords.toLocaleString()} Vocabulary Words
              </span>
            </div>
          )}

          {/* Failed Words Preview */}
          {recentFailedItems.length > 0 && (
            <div className="space-y-2">
              <h4 className="font-display font-semibold text-xs uppercase tracking-wider text-rose-600 dark:text-rose-400">
                Failed Words ({activeJob.failedCount})
              </h4>
              <div className="overflow-x-auto rounded-lg border border-rose-200/80 dark:border-rose-900/50">
                <table className="w-full text-left text-xs">
                  <thead className="bg-rose-50/60 dark:bg-rose-950/30 text-rose-800 dark:text-rose-300">
                    <tr>
                      <th className="px-3 py-2 font-medium">Word</th>
                      <th className="px-3 py-2 font-medium">POS / CEFR</th>
                      <th className="px-3 py-2 font-medium">Error Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rose-100 dark:divide-rose-950/40">
                    {recentFailedItems.map((item) => (
                      <tr key={item.id}>
                        <td className="px-3 py-2 font-semibold text-slate-900 dark:text-slate-100">
                          {item.word}
                        </td>
                        <td className="px-3 py-2 text-slate-600 dark:text-slate-400">
                          {[item.partOfSpeech, item.cefrLevel].filter(Boolean).join(' · ') || '—'}
                        </td>
                        <td className="px-3 py-2 text-rose-700 dark:text-rose-300">
                          {item.lastError}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Activity Log */}
          {activeJob.recentLogs.length > 0 && (
            <div className="space-y-2">
              <h4 className="font-display font-semibold text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Batch Activity Log
              </h4>
              <div className="max-h-56 overflow-y-auto rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 divide-y divide-stone-200/60 dark:divide-slate-800/80 text-xs">
                {[...activeJob.recentLogs].reverse().map((log, idx) => (
                  <div key={`${log.timestamp}_${idx}`} className="px-3 py-2 flex items-start gap-2">
                    {log.level === 'success' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    ) : log.level === 'error' ? (
                      <XCircle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                    ) : log.level === 'warning' ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    ) : (
                      <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                    )}
                    <span className="flex-1 text-slate-700 dark:text-slate-300">{log.message}</span>
                    <span className="font-mono-num text-[11px] text-slate-400 shrink-0">
                      {new Date(log.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Cancel Import Confirmation */}
      <ConfirmModal
        open={cancelModalOpen}
        title="Cancel active bulk import?"
        description={`Pending words (${
          activeJob ? activeJob.pendingCount + activeJob.processingCount : 0
        }) will be marked cancelled. All ${
          activeJob?.savedCount ?? 0
        } already-saved lessons and vocabulary words will remain safe in Supabase.`}
        confirmLabel="Cancel Import"
        destructive
        onConfirm={() => void handleJobControl('cancel')}
        onCancel={() => setCancelModalOpen(false)}
      />
    </div>
  );
};
