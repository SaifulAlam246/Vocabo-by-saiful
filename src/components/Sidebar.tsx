import React from 'react';
import {
  BarChart3,
  BookMarked,
  BookOpenText,
  Brain,
  HelpCircle,
  Home,
  Layers,
  LayoutDashboard,
  Lock,
  LogIn,
  LogOut,
  Menu,
  Moon,
  PlusCircle,
  RotateCw,
  Settings,
  ShieldCheck,
  Sparkles,
  Star,
  Sun,
  TextQuote,
  UserPlus,
  X,
} from 'lucide-react';
import { AppPage } from '../types/vocab';
import { BrandMark } from './BrandLogo';

interface SidebarProps {
  currentPage: AppPage;
  onNavigate: (page: AppPage) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  mobileOpen: boolean;
  onSetMobileOpen: (open: boolean) => void;
  hidden?: boolean;
  hideBottomNav?: boolean;
  canManageContent: boolean;
  isAdmin: boolean;
  adminEmail: string | null;
  isAuthenticated?: boolean;
  userEmail?: string | null;
  onOpenAdminLogin: () => void;
  onSignOutAdmin: () => void;
  onSignOutUser?: () => void;
  counts: {
    parts: number;
    lessons: number;
    words: number;
    structures?: number;
    favorites: number;
    dueRevision: number;
  };
}

interface NavItem {
  id: AppPage;
  label: string;
  icon: React.FC<{ className?: string }>;
  count?: number;
  accent?: boolean;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentPage,
  onNavigate,
  theme,
  onToggleTheme,
  mobileOpen,
  onSetMobileOpen,
  hidden = false,
  hideBottomNav = false,
  canManageContent,
  isAdmin,
  adminEmail,
  isAuthenticated = false,
  userEmail = null,
  onOpenAdminLogin,
  onSignOutAdmin,
  onSignOutUser,
  counts,
}) => {
  if (hidden) return null;

  const navGroups: NavGroup[] = [
    {
      label: 'Learn',
      items: [
        { id: 'landing', label: 'Home', icon: Home },
        { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
        { id: 'parts-lessons', label: 'Parts & Lessons', icon: Layers, count: counts.lessons },
        { id: 'library', label: 'Vocabulary Library', icon: BookMarked, count: counts.words },
        {
          id: 'sentence-structures',
          label: 'Sentence Structures',
          icon: TextQuote,
          count: counts.structures,
        },
      ],
    },
    {
      label: 'Practice',
      items: [
        { id: 'practice-studio', label: 'AI Practice Studio', icon: Sparkles },
        { id: 'flashcards', label: 'Flashcards', icon: Brain },
        { id: 'quiz', label: 'Quiz', icon: HelpCircle },
        { id: 'revision', label: 'Daily Revision', icon: RotateCw, count: counts.dueRevision },
        { id: 'reading', label: 'Reading Mode', icon: BookOpenText },
      ],
    },
    {
      label: 'Insights & Saved',
      items: [
        { id: 'progress', label: 'Progress Tracker', icon: BarChart3 },
        { id: 'favorites', label: 'Favorites', icon: Star, count: counts.favorites },
      ],
    },
    {
      label: 'Workspace',
      items: [
        ...(isAdmin
          ? [{ id: 'admin' as AppPage, label: 'Admin Dashboard', icon: ShieldCheck, accent: true }]
          : []),
        ...(canManageContent
          ? [{ id: 'add-lesson' as AppPage, label: 'Add New Lesson', icon: PlusCircle, accent: true }]
          : []),
        { id: 'settings', label: 'Settings', icon: Settings },
      ],
    },
  ];

  const handleSelect = (page: AppPage) => {
    onNavigate(page);
    onSetMobileOpen(false);
  };

  const renderNavList = () => (
    <nav aria-label="Primary Navigation" className="flex-1 px-3 py-4 overflow-y-auto space-y-5">
      {navGroups.map((group) => (
        <div key={group.label} className="space-y-1">
          <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-400 dark:text-slate-500">
            {group.label}
          </div>
          {group.items.map((item) => {
            const Icon = item.icon;
            const isActive =
              currentPage === item.id ||
              (item.id === 'parts-lessons' &&
                (currentPage === 'lesson-detail' || currentPage === 'edit-lesson'));

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelect(item.id)}
                className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 lg:py-2 min-h-[44px] lg:min-h-[40px] rounded-lg text-[13.5px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 ${
                  isActive
                    ? 'bg-blue-700/[0.08] text-blue-800 dark:bg-blue-500/15 dark:text-blue-300 font-semibold'
                    : item.accent
                      ? 'text-blue-700 hover:bg-stone-100 dark:text-blue-400 dark:hover:bg-slate-800/70'
                      : 'text-slate-600 hover:bg-stone-100/90 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      isActive ? 'text-blue-700 dark:text-blue-400' : ''
                    }`}
                  />
                  <span className="truncate whitespace-nowrap">{item.label}</span>
                </span>
                {typeof item.count === 'number' && item.count > 0 && (
                  <span
                    className={`text-xs font-mono-num tabular-nums shrink-0 ${
                      isActive
                        ? 'text-blue-700 dark:text-blue-300 font-semibold'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      ))}
    </nav>
  );

  const renderFooterActions = () => (
    <div className="p-3 border-t border-stone-200/90 dark:border-slate-800 space-y-1">
      <button
        type="button"
        onClick={onToggleTheme}
        className="w-full flex items-center justify-between px-3 py-2 min-h-[44px] lg:min-h-[40px] rounded-lg text-[13px] font-medium text-slate-600 hover:bg-stone-100/90 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
      >
        <span className="flex items-center gap-2.5">
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          <span>{theme === 'dark' ? 'Light Mode' : 'Dark Mode'}</span>
        </span>
        <span className="text-xs text-slate-400 dark:text-slate-500 font-mono-num">
          {theme === 'dark' ? 'Dark' : 'Light'}
        </span>
      </button>

      {isAdmin ? (
        <button
          type="button"
          onClick={() => {
            onSignOutAdmin();
            onSetMobileOpen(false);
          }}
          title={adminEmail ? `Signed in as ${adminEmail}` : 'Sign out Admin'}
          className="w-full flex items-center justify-between px-3 py-2 min-h-[44px] lg:min-h-[40px] rounded-lg text-xs font-medium text-slate-500 hover:bg-stone-100/90 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 transition-colors"
        >
          <span className="flex items-center gap-2 min-w-0">
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Admin Sign Out</span>
          </span>
        </button>
      ) : isAuthenticated ? (
        <div className="space-y-1 pt-1">
          {userEmail && (
            <div
              title={userEmail}
              className="px-3 py-1.5 rounded-lg bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300 truncate"
            >
              Signed in: <span className="font-medium">{userEmail}</span>
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              if (onSignOutUser) onSignOutUser();
              else onSignOutAdmin();
              onSetMobileOpen(false);
            }}
            className="w-full flex items-center justify-between px-3 py-2 min-h-[44px] lg:min-h-[40px] rounded-lg text-xs font-medium text-rose-700 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-950/40 transition-colors"
          >
            <span className="flex items-center gap-2 min-w-0">
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Log Out</span>
            </span>
          </button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => handleSelect('login')}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 min-h-[44px] lg:min-h-[40px] rounded-lg text-xs font-semibold border border-stone-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-stone-100 dark:hover:bg-slate-800 transition-colors"
            >
              <LogIn className="w-3.5 h-3.5 shrink-0" />
              <span>Sign In</span>
            </button>
            <button
              type="button"
              onClick={() => handleSelect('register')}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 min-h-[44px] lg:min-h-[40px] rounded-lg text-xs font-semibold bg-blue-700 text-white hover:bg-blue-800 transition-colors"
            >
              <UserPlus className="w-3.5 h-3.5 shrink-0" />
              <span>Register</span>
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              onOpenAdminLogin();
              onSetMobileOpen(false);
            }}
            className="w-full flex items-center justify-between px-3 py-2 min-h-[44px] lg:min-h-[40px] rounded-lg text-xs font-medium text-slate-500 hover:bg-stone-100/90 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 transition-colors"
          >
            <span className="flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>Admin Login</span>
            </span>
          </button>
        </>
      )}
    </div>
  );

  const isLessonsActive =
    currentPage === 'parts-lessons' ||
    currentPage === 'lesson-detail' ||
    currentPage === 'edit-lesson';
  const isMoreActive =
    mobileOpen ||
    (currentPage !== 'landing' &&
      !isLessonsActive &&
      currentPage !== 'sentence-structures' &&
      currentPage !== 'practice-studio');

  return (
    <>
      {/* Mobile Compact Top Header (48px) */}
      <header className="lg:hidden sticky top-0 z-30 h-12 flex items-center justify-between gap-2 px-3 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-sm border-b border-stone-200/90 dark:border-slate-800 no-print">
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={() => onSetMobileOpen(true)}
            aria-label="Open navigation menu"
            className="inline-flex items-center justify-center w-11 h-11 min-w-[44px] min-h-[44px] -ml-1.5 rounded-lg text-slate-700 hover:bg-stone-100 dark:text-slate-200 dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 shrink-0"
          >
            <Menu className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => handleSelect('landing')}
            className="inline-flex items-center gap-2 font-display font-bold text-[15px] tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap truncate focus-visible:outline-none min-h-[44px]"
          >
            <BrandMark className="w-6 h-6 shrink-0" />
            <span>Saiful&apos;s Vocab</span>
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="inline-flex items-center justify-center w-11 h-11 min-w-[44px] min-h-[44px] rounded-lg text-slate-600 hover:bg-stone-100 dark:text-slate-300 dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          {canManageContent && (
            <button
              type="button"
              onClick={() => handleSelect('add-lesson')}
              className="inline-flex items-center gap-1.5 px-3 min-h-[44px] rounded-lg text-xs font-semibold bg-blue-700 text-white hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>Add</span>
            </button>
          )}
        </div>
      </header>

      {/* Mobile Slide-Over Drawer */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex no-print" role="dialog" aria-modal="true">
          <div
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-[1px]"
            onClick={() => onSetMobileOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] h-full flex flex-col bg-white dark:bg-[#111827] border-r border-stone-200/90 dark:border-slate-800 shadow-xl">
            <div className="flex items-center justify-between px-4 py-4 border-b border-stone-200/90 dark:border-slate-800">
              <div className="flex items-center gap-2.5 min-w-0">
                <BrandMark className="w-8 h-8 shrink-0" />
                <div className="min-w-0">
                  <div className="font-display font-bold text-sm text-slate-900 dark:text-slate-100 truncate">
                    Saiful&apos;s Vocab
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    Learn Words. Build Fluency.
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onSetMobileOpen(false)}
                aria-label="Close navigation menu"
                className="inline-flex items-center justify-center w-11 h-11 min-w-[44px] min-h-[44px] rounded-lg text-slate-500 hover:bg-stone-100 dark:text-slate-400 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {renderNavList()}
            {renderFooterActions()}
          </aside>
        </div>
      )}

      {/* Thumb-Friendly Mobile Bottom Navigation (52px + safe area) */}
      {!hideBottomNav && !mobileOpen && (
        <nav
          aria-label="Mobile Bottom Navigation"
          className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-md border-t border-stone-200/90 dark:border-slate-800 pb-safe-nav no-print"
        >
          <div className="grid grid-cols-5 h-[52px]">
            <button
              type="button"
              onClick={() => handleSelect('landing')}
              className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] px-1 text-[11px] font-medium transition-colors focus-visible:outline-none ${
                currentPage === 'landing'
                  ? 'text-blue-700 dark:text-blue-400 font-semibold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Home className="w-4 h-4 shrink-0" />
              <span className="truncate leading-none">Home</span>
            </button>

            <button
              type="button"
              onClick={() => handleSelect('parts-lessons')}
              className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] px-1 text-[11px] font-medium transition-colors focus-visible:outline-none ${
                isLessonsActive
                  ? 'text-blue-700 dark:text-blue-400 font-semibold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Layers className="w-4 h-4 shrink-0" />
              <span className="truncate leading-none">Lessons</span>
            </button>

            <button
              type="button"
              onClick={() => handleSelect('sentence-structures')}
              className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] px-1 text-[11px] font-medium transition-colors focus-visible:outline-none ${
                currentPage === 'sentence-structures'
                  ? 'text-blue-700 dark:text-blue-400 font-semibold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <TextQuote className="w-4 h-4 shrink-0" />
              <span className="truncate leading-none">Structures</span>
            </button>

            <button
              type="button"
              onClick={() => handleSelect('practice-studio')}
              className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] px-1 text-[11px] font-medium transition-colors focus-visible:outline-none ${
                currentPage === 'practice-studio'
                  ? 'text-blue-700 dark:text-blue-400 font-semibold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Sparkles className="w-4 h-4 shrink-0" />
              <span className="truncate leading-none">Practice</span>
            </button>

            <button
              type="button"
              onClick={() => onSetMobileOpen(true)}
              aria-label="Open full navigation menu"
              className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] px-1 text-[11px] font-medium transition-colors focus-visible:outline-none ${
                isMoreActive
                  ? 'text-blue-700 dark:text-blue-400 font-semibold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Menu className="w-4 h-4 shrink-0" />
              <span className="truncate leading-none">More</span>
            </button>
          </div>
        </nav>
      )}

      {/* Desktop Persistent Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 lg:sticky lg:top-0 lg:h-screen bg-white dark:bg-[#111827] border-r border-stone-200/90 dark:border-slate-800 no-print">
        <div className="px-5 py-5 border-b border-stone-200/90 dark:border-slate-800">
          <button
            type="button"
            onClick={() => handleSelect('landing')}
            className="flex items-center gap-3 text-left w-full group focus-visible:outline-none"
          >
            <BrandMark className="w-9 h-9 shrink-0 transition-transform duration-150 group-hover:scale-[1.03]" />
            <div className="min-w-0">
              <div className="font-display font-bold text-base tracking-tight text-slate-900 dark:text-slate-100 truncate">
                Saiful&apos;s Vocab
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Learn Words. Build Fluency.
              </div>
            </div>
          </button>
        </div>

        {renderNavList()}
        {renderFooterActions()}
      </aside>
    </>
  );
};
