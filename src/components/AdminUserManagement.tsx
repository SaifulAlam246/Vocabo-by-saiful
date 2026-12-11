import React, { useCallback, useDeferredValue, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import { ManagedUserSummary } from '../types/vocab';
import {
  fetchAdminRegisteredUsers,
  removeRegisteredUserByAdmin,
} from '../services/supabaseAuthService';
import { extractCaughtErrorMessage } from '../utils/apiResponse';
import { ConfirmModal } from './ConfirmModal';

interface AdminUserManagementProps {
  adminEmail: string | null;
  onShowToast: (type: 'success' | 'error' | 'info' | 'warning', message: string) => void;
}

function formatDateDisplay(iso: string | null): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export const AdminUserManagement: React.FC<AdminUserManagementProps> = ({
  adminEmail,
  onShowToast,
}) => {
  const [users, setUsers] = useState<ManagedUserSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [adminCount, setAdminCount] = useState(0);
  const [verifiedCount, setVerifiedCount] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearch = useDeferredValue(searchQuery);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [userToDelete, setUserToDelete] = useState<ManagedUserSummary | null>(null);

  const loadUsers = useCallback(
    async (targetPage: number, search: string) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchAdminRegisteredUsers({
          search,
          page: targetPage,
          perPage: 25,
        });
        setUsers(res.users);
        setTotal(res.total);
        setPage(res.page);
        setTotalPages(res.totalPages);
        setAdminCount(res.adminCount);
        setVerifiedCount(res.verifiedCount);
      } catch (err) {
        setError(extractCaughtErrorMessage(err, 'Unable to load registered users.'));
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    void loadUsers(page, deferredSearch);
  }, [loadUsers, page, deferredSearch]);

  const handleCopyId = async (userId: string) => {
    try {
      await navigator.clipboard.writeText(userId);
      onShowToast('success', 'User ID copied to clipboard.');
    } catch {
      onShowToast('error', 'Unable to copy User ID.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!userToDelete || deletingId) return;
    const target = userToDelete;
    setDeletingId(target.id);
    try {
      const res = await removeRegisteredUserByAdmin(target.id);
      setUserToDelete(null);
      onShowToast('success', res.message || `Removed account ${target.email || target.id}.`);
      await loadUsers(page, deferredSearch);
    } catch (err) {
      onShowToast(
        'error',
        extractCaughtErrorMessage(err, 'Failed to remove user account.')
      );
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Refresh */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display font-semibold text-lg text-slate-900 dark:text-slate-100">
            Registered User Management
          </h2>
          <p className="mt-0.5 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            View and search registered Supabase Auth accounts. Protected Admin accounts (including{' '}
            <span className="font-medium text-slate-800 dark:text-slate-200">
              {adminEmail || 'your active account'}
            </span>
            ) cannot be deleted here.
          </p>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => void loadUsers(page, deferredSearch)}
          className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[44px] sm:min-h-[40px] rounded-lg text-xs font-medium bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-[#F7F7F4] dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{loading ? 'Loading...' : 'Refresh Users'}</span>
        </button>
      </div>

      {/* Summary Counts */}
      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-3.5 sm:p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Matching Users
          </div>
          <div className="mt-1 font-mono-num text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
            {total}
          </div>
        </div>
        <div className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-3.5 sm:p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Verified Emails
          </div>
          <div className="mt-1 font-mono-num text-xl sm:text-2xl font-bold text-emerald-700 dark:text-emerald-400">
            {verifiedCount}
          </div>
        </div>
        <div className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-3.5 sm:p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Protected Admins
          </div>
          <div className="mt-1 font-mono-num text-xl sm:text-2xl font-bold text-blue-700 dark:text-blue-400">
            {adminCount}
          </div>
        </div>
      </div>

      {/* Search Bar */}
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            setPage(1);
          }}
          placeholder="Search registered users by email or User ID..."
          aria-label="Search registered users by email"
          className="w-full pl-10 pr-4 py-2.5 min-h-[44px] rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700"
        />
      </div>

      {/* Error Banner */}
      {error && (
        <div className="rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-900/60 p-4 text-xs sm:text-sm text-amber-800 dark:text-amber-200 space-y-1.5">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Unable to Load User Directory</span>
          </div>
          <p className="leading-relaxed">{error}</p>
        </div>
      )}

      {/* Data Safety Notice */}
      <div className="rounded-xl bg-blue-50/70 dark:bg-blue-950/25 border border-blue-200/80 dark:border-blue-900/50 px-4 py-3 text-xs text-blue-800 dark:text-blue-200">
        Removing a regular user permanently deletes their Supabase Auth login so they cannot sign in
        again. Shared vocabulary, lessons, stories, and sentence structures are never deleted.
        Personal learner progress stored locally on a user&apos;s own browser stays isolated to that
        device.
      </div>

      {/* Users List */}
      {!error && !loading && users.length === 0 ? (
        <div className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-10 text-center space-y-2">
          <Users className="w-7 h-7 text-slate-400 mx-auto" />
          <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
            {deferredSearch.trim()
              ? 'No registered users match your email search.'
              : 'No registered users found yet.'}
          </p>
        </div>
      ) : (
        <>
          {/* Mobile-First Cards (< md) */}
          <div className="grid grid-cols-1 gap-3 md:hidden">
            {users.map((u) => (
              <div
                key={u.id}
                className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium text-sm text-slate-900 dark:text-slate-100 break-all">
                      {u.email || '(No email)'}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      {u.isAdmin ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                          <ShieldCheck className="w-3 h-3" />
                          <span>{u.isSelf ? 'Admin (You)' : 'Protected Admin'}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium bg-stone-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          Regular User
                        </span>
                      )}

                      {u.isVerified ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                          <UserCheck className="w-3 h-3" />
                          <span>Verified</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                          <Clock className="w-3 h-3" />
                          <span>Pending</span>
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="text-xs text-slate-500 dark:text-slate-400 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] truncate">{u.id}</span>
                    <button
                      type="button"
                      onClick={() => void handleCopyId(u.id)}
                      aria-label={`Copy User ID for ${u.email}`}
                      className="inline-flex items-center gap-1 px-2.5 min-h-[36px] rounded-md border border-stone-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-stone-50 dark:hover:bg-slate-800 shrink-0"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copy ID</span>
                    </button>
                  </div>
                  <div>Joined: {formatDateDisplay(u.createdAt)}</div>
                </div>

                {!u.isAdmin && !u.isSelf && (
                  <button
                    type="button"
                    disabled={deletingId === u.id}
                    onClick={() => setUserToDelete(u)}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[44px] rounded-lg text-xs font-semibold border border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{deletingId === u.id ? 'Removing...' : 'Remove User'}</span>
                  </button>
                )}
              </div>
            ))}
          </div>

          {/* Desktop Table (md+) */}
          <div className="hidden md:block rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-stone-200/80 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">Email &amp; Role</th>
                  <th className="py-3 px-4">Supabase Auth User ID</th>
                  <th className="py-3 px-4">Verification</th>
                  <th className="py-3 px-4">Created</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200/70 dark:divide-slate-800 text-sm">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-[#F7F7F4]/60 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {u.email || '(No email)'}
                      </div>
                      <div className="mt-0.5">
                        {u.isAdmin ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 dark:text-blue-400">
                            <ShieldCheck className="w-3 h-3" />
                            <span>{u.isSelf ? 'Admin (Current Session)' : 'Protected Admin'}</span>
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            Regular User
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2">
                        <code className="text-xs font-mono text-slate-600 dark:text-slate-300">
                          {u.id}
                        </code>
                        <button
                          type="button"
                          onClick={() => void handleCopyId(u.id)}
                          aria-label={`Copy User ID ${u.id}`}
                          className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      {u.isVerified ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Verified</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400">
                          <Clock className="w-3.5 h-3.5" />
                          <span>Pending</span>
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {formatDateDisplay(u.createdAt)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {u.isAdmin || u.isSelf ? (
                        <span className="text-xs font-medium text-slate-400 dark:text-slate-500">
                          Protected
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={deletingId === u.id}
                          onClick={() => setUserToDelete(u)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg text-xs font-semibold border border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{deletingId === u.id ? 'Removing...' : 'Remove'}</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between gap-2 pt-2">
              <button
                type="button"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3.5 py-2 min-h-[44px] sm:min-h-[38px] rounded-lg text-xs font-medium border border-stone-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-40"
              >
                Previous
              </button>
              <span className="text-xs font-mono-num text-slate-500 dark:text-slate-400">
                Page {page} of {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages || loading}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-3.5 py-2 min-h-[44px] sm:min-h-[38px] rounded-lg text-xs font-medium border border-stone-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          )}
        </>
      )}

      <ConfirmModal
        open={Boolean(userToDelete)}
        title={`Remove User ${userToDelete?.email || ''}?`}
        description={`This permanently deletes the Supabase Auth account (${userToDelete?.id ?? ''}) so this user can no longer sign in. Shared vocabulary, lessons, stories, and sentence structures will remain completely untouched.`}
        confirmLabel={deletingId ? 'Removing...' : 'Remove User'}
        destructive
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => {
          if (!deletingId) setUserToDelete(null);
        }}
      />
    </div>
  );
};
