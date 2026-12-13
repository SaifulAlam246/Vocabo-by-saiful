import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  Lock,
  LogIn,
  LogOut,
  Moon,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { AppSettings, SupabaseSetupStatus, VocabStoreData } from '../types/vocab';
import { exportStoreToJson, validateBackupJson } from '../utils/storage';

interface SettingsViewProps {
  storeData: VocabStoreData;
  supabaseConfigured: boolean;
  supabaseConfigError?: string | null;
  setupStatus?: SupabaseSetupStatus | null;
  isAdmin: boolean;
  adminEmail: string | null;
  isAuthenticated?: boolean;
  userEmail?: string | null;
  emailVerified?: boolean;
  syncing: boolean;
  cloudProgressStatus?: 'idle' | 'loading' | 'hydrated' | 'error' | 'missing_table';
  cloudProgressSyncing?: boolean;
  cloudProgressError?: string | null;
  cloudLastSyncedAt?: string | null;
  onRetryCloudProgressSync?: () => Promise<unknown>;
  onVerifyDatabaseSetup: () => Promise<SupabaseSetupStatus | null>;
  onRefreshSupabase: () => Promise<void>;
  onOpenAdminLogin: () => void;
  onOpenAdminDashboard: () => void;
  onNavigateLogin?: () => void;
  onNavigateRegister?: () => void;
  onSignOutUser?: () => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onImportBackup: (imported: VocabStoreData, mode: 'replace' | 'merge') => void;
  onRestoreSample: () => void;
  onRequestDeleteAll: () => void;
  onShowToast: (type: 'success' | 'error' | 'info' | 'warning', message: string) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  storeData,
  supabaseConfigured,
  supabaseConfigError,
  setupStatus,
  isAdmin,
  adminEmail,
  isAuthenticated = false,
  userEmail = null,
  emailVerified = false,
  syncing,
  cloudProgressStatus = 'idle',
  cloudProgressSyncing = false,
  cloudProgressError = null,
  cloudLastSyncedAt = null,
  onRetryCloudProgressSync,
  onVerifyDatabaseSetup,
  onRefreshSupabase,
  onOpenAdminLogin,
  onOpenAdminDashboard,
  onNavigateLogin,
  onNavigateRegister,
  onSignOutUser,
  onUpdateSettings,
  onImportBackup,
  onRestoreSample,
  onRequestDeleteAll,
  onShowToast,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingImport, setPendingImport] = useState<VocabStoreData | null>(null);

  const handleExport = () => {
    const json = exportStoreToJson(storeData);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateStr = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `saifuls-vocab-backup-${dateStr}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onShowToast('success', 'Backup JSON downloaded successfully.');
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const validation = validateBackupJson(text);
      if (!validation.valid || !validation.data) {
        onShowToast('error', validation.error || 'Invalid backup file.');
        return;
      }
      setPendingImport(validation.data);
    } catch {
      onShowToast('error', 'Failed to read the selected file.');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-blue-700 dark:text-blue-400">
          Workspace Preferences
        </p>
        <h1 className="mt-1 font-display font-bold text-2xl sm:text-3xl tracking-tight text-slate-900 dark:text-slate-100">
          Settings &amp; Backup
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Customize your workspace appearance, Part structure, cloud sync, and personal progress
          backups.
        </p>
      </div>

      {/* Account & Session */}
      {supabaseConfigured && (
        <section className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-5 sm:p-6 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                <h2 className="font-display font-semibold text-base text-slate-900 dark:text-slate-100">
                  Learner Account &amp; Session
                </h2>
              </div>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                {isAuthenticated
                  ? `Signed in as ${userEmail || 'Authenticated User'} (${
                      isAdmin ? 'Administrator' : 'Regular User'
                    }${emailVerified ? ' · Email Verified' : ''}).`
                  : 'Sign in or create a learner account to maintain your personal session.'}
              </p>
            </div>
          </div>

          {isAuthenticated && (
            <div className="rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="text-slate-600 dark:text-slate-300">
                <span className="font-semibold text-slate-800 dark:text-slate-100">
                  Cloud Progress Sync:{' '}
                </span>
                {cloudProgressSyncing || cloudProgressStatus === 'loading' ? (
                  <span className="text-blue-700 dark:text-blue-400">Syncing with Supabase…</span>
                ) : cloudProgressStatus === 'error' || cloudProgressError ? (
                  <span className="text-amber-700 dark:text-amber-300">
                    Pending sync ({cloudProgressError || 'offline'})
                  </span>
                ) : cloudLastSyncedAt ? (
                  <span className="text-emerald-700 dark:text-emerald-400">
                    Synced ({new Date(cloudLastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})
                  </span>
                ) : (
                  <span>Ready</span>
                )}
              </div>
              {onRetryCloudProgressSync && (
                <button
                  type="button"
                  disabled={cloudProgressSyncing}
                  onClick={() => void onRetryCloudProgressSync()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-[34px] rounded-lg font-semibold bg-white dark:bg-[#111827] border border-stone-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${cloudProgressSyncing ? 'animate-spin' : ''}`} />
                  <span>Sync Progress Now</span>
                </button>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-2.5">
            {isAuthenticated ? (
              onSignOutUser && (
                <button
                  type="button"
                  onClick={onSignOutUser}
                  className="inline-flex items-center gap-2 px-4 py-2 min-h-[44px] rounded-lg text-sm font-semibold border border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Log Out</span>
                </button>
              )
            ) : (
              <>
                {onNavigateLogin && (
                  <button
                    type="button"
                    onClick={onNavigateLogin}
                    className="inline-flex items-center gap-2 px-4 py-2 min-h-[44px] rounded-lg text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 transition-colors"
                  >
                    <LogIn className="w-4 h-4" />
                    <span>Sign In</span>
                  </button>
                )}
                {onNavigateRegister && (
                  <button
                    type="button"
                    onClick={onNavigateRegister}
                    className="inline-flex items-center gap-2 px-4 py-2 min-h-[44px] rounded-lg text-sm font-medium border border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-[#F7F7F4] dark:hover:bg-slate-800 transition-colors"
                  >
                    <UserPlus className="w-4 h-4" />
                    <span>Create Account</span>
                  </button>
                )}
              </>
            )}
          </div>
        </section>
      )}

      {/* Supabase Sync & Admin Access */}
      <section className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-blue-700 dark:text-blue-400" />
              <h2 className="font-display font-semibold text-base text-slate-900 dark:text-slate-100">
                Shared Vocabulary Database &amp; Admin Access
              </h2>
            </div>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              {supabaseConfigured
                ? isAuthenticated
                  ? 'Shared vocabulary content syncs globally from Supabase. Your favorites, quiz history, sentence structures progress, and revision state sync privately to your account across devices with offline caching.'
                  : 'Vocabulary content syncs globally from Supabase. Sign in to sync your favorites, quiz history, and revision progress across devices.'
                : supabaseConfigError
                  ? `Supabase configuration issue: ${supabaseConfigError} Running safely in local browser mode.`
                  : 'Supabase environment variables are not configured yet; currently running in local browser mode.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2.5">
          {supabaseConfigured && (
            <>
              <button
                type="button"
                disabled={syncing}
                onClick={() => void onRefreshSupabase()}
                className="inline-flex items-center gap-2 px-4 py-2 min-h-[44px] sm:min-h-[42px] rounded-lg text-sm font-medium border border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-[#F7F7F4] dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
              >
                <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
                <span>{syncing ? 'Syncing...' : 'Refresh Vocabulary from Supabase'}</span>
              </button>

              <button
                type="button"
                disabled={syncing}
                onClick={() => void onVerifyDatabaseSetup()}
                className="inline-flex items-center gap-2 px-4 py-2 min-h-[44px] sm:min-h-[42px] rounded-lg text-sm font-medium border border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-[#F7F7F4] dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
              >
                <ShieldCheck className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                <span>Verify Database Tables</span>
              </button>
            </>
          )}

          {isAdmin ? (
            <button
              type="button"
              onClick={onOpenAdminDashboard}
              className="inline-flex items-center gap-2 px-4 py-2 min-h-[44px] sm:min-h-[42px] rounded-lg text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 transition-colors"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>Open Admin Dashboard ({adminEmail || 'Admin'})</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenAdminLogin}
              className="inline-flex items-center gap-2 px-4 py-2 min-h-[44px] sm:min-h-[42px] rounded-lg text-sm font-medium border border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-[#F7F7F4] dark:hover:bg-slate-800 transition-colors"
            >
              <Lock className="w-4 h-4" />
              <span>Admin Login</span>
            </button>
          )}
        </div>

        {supabaseConfigured && setupStatus && (
          <div
            className={`rounded-lg border p-3.5 text-xs space-y-2 ${
              setupStatus.allTablesReady
                ? 'bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900/50 text-emerald-800 dark:text-emerald-200'
                : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900/60 text-amber-800 dark:text-amber-200'
            }`}
          >
            <div className="flex items-center gap-2 font-semibold">
              {setupStatus.allTablesReady ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span>{setupStatus.summary}</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 pt-1">
              {setupStatus.tables.map((t) => (
                <div
                  key={t.tableName}
                  className="flex items-center gap-1.5 font-mono text-[11px]"
                >
                  {t.exists ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                  )}
                  <span className="truncate">{t.tableName}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Appearance */}
      <section className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-5 sm:p-6">
        <h2 className="font-display font-semibold text-base text-slate-900 dark:text-slate-100">
          Appearance
        </h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Choose between Light and Dark theme for comfortable study.
        </p>

        <div className="mt-4 flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={() => onUpdateSettings({ theme: 'light' })}
            className={`inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] sm:min-h-[42px] rounded-lg text-sm font-medium border transition-colors ${
              storeData.settings.theme === 'light'
                ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-600 text-blue-700 dark:text-blue-300'
                : 'border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-[#F7F7F4] dark:hover:bg-slate-800'
            }`}
          >
            <Sun className="w-4 h-4" />
            <span>Light Mode</span>
          </button>

          <button
            type="button"
            onClick={() => onUpdateSettings({ theme: 'dark' })}
            className={`inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] sm:min-h-[42px] rounded-lg text-sm font-medium border transition-colors ${
              storeData.settings.theme === 'dark'
                ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-600 text-blue-700 dark:text-blue-300'
                : 'border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-[#F7F7F4] dark:hover:bg-slate-800'
            }`}
          >
            <Moon className="w-4 h-4" />
            <span>Dark Mode</span>
          </button>
        </div>
      </section>

      {/* Curriculum Structure */}
      <section className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-5 sm:p-6">
        <h2 className="font-display font-semibold text-base text-slate-900 dark:text-slate-100">
          Part &amp; Lesson Structure
        </h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          By default, each Part groups 5 Lessons of 10 words each (50 words per Part).
        </p>

        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="lessons-per-part-input"
              className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
            >
              Lessons per Part
            </label>
            <input
              id="lessons-per-part-input"
              type="number"
              min={1}
              max={20}
              value={storeData.settings.lessonsPerPart}
              onChange={(e) =>
                onUpdateSettings({
                  lessonsPerPart: Math.max(1, Math.min(20, parseInt(e.target.value || '5', 10))),
                })
              }
              className="w-full px-3 py-2 min-h-[44px] rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm font-mono-num text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>

          <div>
            <label
              htmlFor="words-per-lesson-input"
              className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
            >
              Default Words per Lesson
            </label>
            <input
              id="words-per-lesson-input"
              type="number"
              min={1}
              max={50}
              value={storeData.settings.wordsPerLesson}
              onChange={(e) =>
                onUpdateSettings({
                  wordsPerLesson: Math.max(1, Math.min(50, parseInt(e.target.value || '10', 10))),
                })
              }
              className="w-full px-3 py-2 min-h-[44px] rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm font-mono-num text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>
        </div>
      </section>

      {/* Backup & Restore */}
      <section className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-5 sm:p-6 space-y-4">
        <div>
          <h2 className="font-display font-semibold text-base text-slate-900 dark:text-slate-100">
            Backup &amp; Restore
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Export a full JSON snapshot of your lessons and personal study progress.
            {!supabaseConfigured &&
              ' In local mode, you can also import backups or reload Sample Lesson 1.1.'}
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 transition-colors"
          >
            <Download className="w-4 h-4" />
            <span>Export All Data (JSON)</span>
          </button>

          {!supabaseConfigured && (
            <>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg text-sm font-medium border border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-[#F7F7F4] dark:hover:bg-slate-800 transition-colors"
              >
                <Upload className="w-4 h-4" />
                <span>Import Backup JSON</span>
              </button>

              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleFileSelected}
                className="hidden"
              />

              <button
                type="button"
                onClick={onRestoreSample}
                className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg text-sm font-medium border border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-[#F7F7F4] dark:hover:bg-slate-800 transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Load Sample Lesson 1.1</span>
              </button>
            </>
          )}
        </div>

        {pendingImport && !supabaseConfigured && (
          <div className="rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/90 dark:border-slate-700 p-4 space-y-3">
            <div className="text-sm text-slate-800 dark:text-slate-200">
              Backup verified:{' '}
              <span className="font-semibold font-mono-num">{pendingImport.lessons.length}</span>{' '}
              lessons found (
              <span className="font-mono-num">
                {pendingImport.lessons.reduce((s, l) => s + l.words.length, 0)}
              </span>{' '}
              words). Choose how to restore:
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  onImportBackup(pendingImport, 'merge');
                  setPendingImport(null);
                }}
                className="px-4 py-2 min-h-[44px] sm:min-h-[36px] rounded-lg text-xs font-semibold bg-blue-700 text-white hover:bg-blue-800"
              >
                Merge with Existing
              </button>
              <button
                type="button"
                onClick={() => {
                  onImportBackup(pendingImport, 'replace');
                  setPendingImport(null);
                }}
                className="px-4 py-2 min-h-[44px] sm:min-h-[36px] rounded-lg text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700"
              >
                Replace All Data
              </button>
              <button
                type="button"
                onClick={() => setPendingImport(null)}
                className="px-4 py-2 min-h-[44px] sm:min-h-[36px] rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-stone-200/60 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Danger Zone */}
      <section className="rounded-xl bg-white dark:bg-[#111827] border border-rose-200 dark:border-rose-900/50 p-5 sm:p-6">
        <h2 className="font-display font-semibold text-base text-rose-700 dark:text-rose-400">
          {supabaseConfigured ? 'Reset Personal Study Progress' : 'Danger Zone'}
        </h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          {supabaseConfigured
            ? 'Clear your personal favorites, quiz history, and revision progress on this browser. Shared Supabase vocabulary is never deleted.'
            : 'Permanently delete all saved lessons, favorites, quiz history, and revision progress from this browser.'}
        </p>
        <button
          type="button"
          onClick={onRequestDeleteAll}
          className="mt-4 inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg text-sm font-semibold bg-rose-600 text-white hover:bg-rose-700 transition-colors"
        >
          <Trash2 className="w-4 h-4" />
          <span>
            {supabaseConfigured ? 'Reset Browser Progress' : 'Delete All Data'}
          </span>
        </button>
      </section>
    </div>
  );
};
