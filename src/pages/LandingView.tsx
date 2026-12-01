import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  BookMarked,
  BookOpen,
  BookOpenText,
  Brain,
  ChevronRight,
  Compass,
  HelpCircle,
  Layers,
  Lock,
  LogIn,
  LogOut,
  Menu,
  Moon,
  RotateCw,
  ShieldCheck,
  Sparkles,
  Star,
  Sun,
  TextQuote,
  UserPlus,
  Volume2,
  X,
} from 'lucide-react';
import { SAMPLE_LESSON_1_1 } from '../data/sampleLesson';
import { AppPage, Lesson, PartRecord } from '../types/vocab';
import { groupLessonsIntoParts, sortLessons } from '../utils/numbering';
import {
  isSpeechSynthesisSupported,
  PronunciationAccent,
  speakEnglishText,
} from '../utils/speech';
import { BrandLogo } from '../components/BrandLogo';

interface LandingViewProps {
  lessons: Lesson[];
  partRecords: PartRecord[];
  lessonsPerPart: number;
  theme: 'light' | 'dark';
  isAdmin: boolean;
  adminEmail: string | null;
  isAuthenticated?: boolean;
  userEmail?: string | null;
  isLoadingData: boolean;
  onToggleTheme: () => void;
  onNavigate: (page: AppPage) => void;
  onOpenLesson: (lessonId: string) => void;
  onOpenAdminLogin: () => void;
  onSignOutAdmin: () => void;
  onSignOutUser?: () => void;
}

type AccentTone = 'blue' | 'indigo' | 'violet' | 'cyan' | 'teal';

const JOURNEY_ACCENTS: Record<
  AccentTone,
  {
    bar: string;
    stepText: string;
    nodeBg: string;
    cardHover: string;
  }
> = {
  blue: {
    bar: 'from-blue-600 to-indigo-600',
    stepText: 'text-blue-700 dark:text-blue-400',
    nodeBg: 'bg-gradient-to-br from-blue-600 to-indigo-700 text-white shadow-blue-700/25',
    cardHover: 'hover:border-blue-300/90 dark:hover:border-blue-700/70',
  },
  indigo: {
    bar: 'from-indigo-600 to-violet-600',
    stepText: 'text-indigo-700 dark:text-indigo-400',
    nodeBg: 'bg-gradient-to-br from-indigo-600 to-violet-700 text-white shadow-indigo-700/25',
    cardHover: 'hover:border-indigo-300/90 dark:hover:border-indigo-700/70',
  },
  violet: {
    bar: 'from-violet-600 to-purple-600',
    stepText: 'text-violet-700 dark:text-violet-400',
    nodeBg: 'bg-gradient-to-br from-violet-600 to-purple-700 text-white shadow-violet-700/25',
    cardHover: 'hover:border-violet-300/90 dark:hover:border-violet-700/70',
  },
  cyan: {
    bar: 'from-cyan-600 to-blue-600',
    stepText: 'text-cyan-700 dark:text-cyan-400',
    nodeBg: 'bg-gradient-to-br from-cyan-600 to-blue-700 text-white shadow-cyan-700/25',
    cardHover: 'hover:border-cyan-300/90 dark:hover:border-cyan-700/70',
  },
  teal: {
    bar: 'from-teal-500 to-cyan-600',
    stepText: 'text-teal-700 dark:text-teal-400',
    nodeBg: 'bg-gradient-to-br from-teal-600 to-cyan-700 text-white shadow-teal-700/25',
    cardHover: 'hover:border-teal-300/90 dark:hover:border-teal-700/70',
  },
};

const MODULE_ACCENTS: Record<
  AccentTone,
  {
    iconWrap: string;
    cardHover: string;
    actionText: string;
  }
> = {
  blue: {
    iconWrap:
      'bg-blue-600/10 text-blue-700 border border-blue-200/80 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-800/60',
    cardHover: 'hover:border-blue-300 dark:hover:border-blue-700/70',
    actionText: 'text-blue-700 dark:text-blue-400',
  },
  indigo: {
    iconWrap:
      'bg-indigo-600/10 text-indigo-700 border border-indigo-200/80 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-800/60',
    cardHover: 'hover:border-indigo-300 dark:hover:border-indigo-700/70',
    actionText: 'text-indigo-700 dark:text-indigo-400',
  },
  violet: {
    iconWrap:
      'bg-violet-600/10 text-violet-700 border border-violet-200/80 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-800/60',
    cardHover: 'hover:border-violet-300 dark:hover:border-violet-700/70',
    actionText: 'text-violet-700 dark:text-violet-400',
  },
  cyan: {
    iconWrap:
      'bg-cyan-600/10 text-cyan-700 border border-cyan-200/80 dark:bg-cyan-500/15 dark:text-cyan-300 dark:border-cyan-800/60',
    cardHover: 'hover:border-cyan-300 dark:hover:border-cyan-700/70',
    actionText: 'text-cyan-700 dark:text-cyan-400',
  },
  teal: {
    iconWrap:
      'bg-teal-600/10 text-teal-700 border border-teal-200/80 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-800/60',
    cardHover: 'hover:border-teal-300 dark:hover:border-teal-700/70',
    actionText: 'text-teal-700 dark:text-teal-400',
  },
};

export const LandingView: React.FC<LandingViewProps> = ({
  lessons,
  partRecords,
  lessonsPerPart,
  theme,
  isAdmin,
  adminEmail,
  isAuthenticated = false,
  userEmail = null,
  isLoadingData,
  onToggleTheme,
  onNavigate,
  onOpenLesson,
  onOpenAdminLogin,
  onSignOutAdmin,
  onSignOutUser,
}) => {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [specimenIndex, setSpecimenIndex] = useState(0);
  const [speakingAccent, setSpeakingAccent] = useState<PronunciationAccent | null>(null);
  const speechSupported = useMemo(() => isSpeechSynthesisSupported(), []);

  const stats = useMemo(() => {
    const parts = groupLessonsIntoParts(lessons, lessonsPerPart, partRecords);
    const totalWords = lessons.reduce((sum, l) => sum + l.words.length, 0);
    const totalStories = lessons.filter((l) => Boolean(l.story && l.story.trim())).length;
    return {
      totalParts: parts.length,
      totalLessons: lessons.length,
      totalWords,
      totalStories,
      previewParts: parts.slice(0, 4),
    };
  }, [lessons, lessonsPerPart, partRecords]);

  // Real specimen words pulled directly from loaded curriculum (or initial sample while loading)
  const specimenEntries = useMemo(() => {
    const sorted = sortLessons(lessons);
    const entries: Array<{ lesson: Lesson; word: Lesson['words'][number]; isLive: boolean }> = [];
    for (const lesson of sorted.slice(0, 3)) {
      for (const word of lesson.words.slice(0, 3)) {
        entries.push({ lesson, word, isLive: true });
      }
      if (entries.length >= 6) break;
    }
    if (entries.length === 0) {
      for (const word of SAMPLE_LESSON_1_1.words.slice(0, 4)) {
        entries.push({ lesson: SAMPLE_LESSON_1_1, word, isLive: false });
      }
    }
    return entries;
  }, [lessons]);

  const safeSpecimenIndex =
    specimenEntries.length > 0 ? specimenIndex % specimenEntries.length : 0;
  const activeSpecimen = specimenEntries[safeSpecimenIndex];

  const handleSpeakSpecimen = (accent: PronunciationAccent) => {
    if (!activeSpecimen) return;
    speakEnglishText(activeSpecimen.word.word, accent, {
      onStart: () => setSpeakingAccent(accent),
      onEnd: () => setSpeakingAccent((prev) => (prev === accent ? null : prev)),
    });
  };

  const handleNavClick = (page: AppPage) => {
    setMobileNavOpen(false);
    onNavigate(page);
  };

  const scrollToTop = () => {
    setMobileNavOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const journeySteps: Array<{
    step: string;
    title: string;
    description: string;
    tone: AccentTone;
    icon: React.FC<{ className?: string }>;
  }> = [
    {
      step: '01',
      title: 'Part',
      description: `Every Part groups ${lessonsPerPart} lessons (${lessonsPerPart * 10} words) into clear study milestones.`,
      tone: 'blue',
      icon: Layers,
    },
    {
      step: '02',
      title: 'Lessons',
      description:
        'Each Lesson pairs 10 curated Oxford 3000 words with a context story and Bangla summary.',
      tone: 'indigo',
      icon: BookOpen,
    },
    {
      step: '03',
      title: 'Vocabulary',
      description:
        'Study clear Bangla meanings, everyday sentences, synonyms, antonyms, and pronunciation.',
      tone: 'violet',
      icon: BookMarked,
    },
    {
      step: '04',
      title: 'Practice',
      description:
        'Strengthen recall with active Flashcards, 5 Quiz modes, and focus Reading Mode.',
      tone: 'cyan',
      icon: Brain,
    },
    {
      step: '05',
      title: 'Revision',
      description:
        'Retain due and difficult words using spaced repetition and your Favorites bookmark list.',
      tone: 'teal',
      icon: RotateCw,
    },
  ];

  const studyModules: Array<{
    page: AppPage;
    title: string;
    description: string;
    actionLabel: string;
    tone: AccentTone;
    icon: React.FC<{ className?: string }>;
  }> = [
    {
      page: 'flashcards',
      title: 'Flashcards',
      description:
        'Active recall cards filtered by Part, Lesson, Favorites, or Need Practice with keyboard shortcuts.',
      actionLabel: 'Open Flashcards',
      tone: 'indigo',
      icon: Brain,
    },
    {
      page: 'quiz',
      title: 'Interactive Quizzes',
      description:
        'Five quiz formats covering English-to-Bangla, Bangla-to-English, fill-in-the-blank, synonyms, and antonyms.',
      actionLabel: 'Take a Quiz',
      tone: 'violet',
      icon: HelpCircle,
    },
    {
      page: 'revision',
      title: 'Daily Revision',
      description:
        'Spaced repetition queues due and difficult words each day with flexible 10, 20, or 30 word targets.',
      actionLabel: 'Start Revision',
      tone: 'cyan',
      icon: RotateCw,
    },
    {
      page: 'reading',
      title: 'Reading Practice',
      description:
        'Read lesson stories in clean focus mode with toggleable Bangla summaries and story word reviews.',
      actionLabel: 'Open Reading Mode',
      tone: 'blue',
      icon: BookOpenText,
    },
    {
      page: 'progress',
      title: 'Learning Progress',
      description:
        'Track completed lessons, known vs. difficult ratio, study streaks, and Part completion metrics.',
      actionLabel: 'View Progress',
      tone: 'teal',
      icon: BarChart3,
    },
    {
      page: 'favorites',
      title: 'Favorites & Bookmarks',
      description:
        'Save priority or challenging vocabulary words and launch focused Favorites revision anytime.',
      actionLabel: 'View Favorites',
      tone: 'indigo',
      icon: Star,
    },
  ];

  return (
    <div className="min-h-screen flex flex-col overflow-x-clip bg-[#EEF2FA] dark:bg-[#080D1A] text-slate-900 dark:text-slate-100">
      {/* Sticky Top Navigation Bar */}
      <header className="sticky top-0 z-40 bg-white/90 dark:bg-[#0B1120]/90 backdrop-blur-md border-b border-indigo-100/80 dark:border-slate-800/90">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-3 sm:gap-8">
          <button
            type="button"
            onClick={scrollToTop}
            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 rounded-lg shrink-0"
          >
            <BrandLogo size="md" />
          </button>

          <nav
            aria-label="Primary Landing Navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-300"
          >
            <button
              type="button"
              onClick={scrollToTop}
              className="text-indigo-950 dark:text-white underline underline-offset-8 decoration-indigo-600 dark:decoration-cyan-400 decoration-2 whitespace-nowrap shrink-0 focus-visible:outline-none"
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => handleNavClick('library')}
              className="hover:text-indigo-900 dark:hover:text-white hover:underline underline-offset-8 decoration-indigo-400/70 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none"
            >
              Vocabulary
            </button>
            <button
              type="button"
              onClick={() => handleNavClick('parts-lessons')}
              className="hover:text-indigo-900 dark:hover:text-white hover:underline underline-offset-8 decoration-indigo-400/70 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none"
            >
              Parts &amp; Lessons
            </button>
            <button
              type="button"
              onClick={() => handleNavClick('sentence-structures')}
              className="hover:text-indigo-900 dark:hover:text-white hover:underline underline-offset-8 decoration-indigo-400/70 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none"
            >
              Sentence Structures
            </button>
            <button
              type="button"
              onClick={() => handleNavClick('dashboard')}
              className="hover:text-indigo-900 dark:hover:text-white hover:underline underline-offset-8 decoration-indigo-400/70 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none"
            >
              Learning Dashboard
            </button>
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="inline-flex items-center justify-center w-11 h-11 sm:w-10 sm:h-10 rounded-lg border border-indigo-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 text-slate-700 dark:text-slate-300 hover:bg-indigo-50 dark:hover:bg-slate-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 shrink-0"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {isAdmin ? (
              <button
                type="button"
                onClick={() => handleNavClick('admin')}
                className="hidden sm:inline-flex items-center gap-2 px-4 py-2 min-h-[42px] rounded-lg text-xs font-semibold bg-gradient-to-r from-blue-700 to-indigo-700 text-white hover:from-blue-800 hover:to-indigo-800 shadow-sm shadow-indigo-900/20 transition-all whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Admin Dashboard</span>
              </button>
            ) : isAuthenticated ? (
              <div className="hidden sm:flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleNavClick('dashboard')}
                  title={userEmail ? `Signed in as ${userEmail}` : 'Dashboard'}
                  className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[42px] rounded-lg text-xs font-semibold bg-blue-700 text-white hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <span>My Dashboard</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (onSignOutUser) onSignOutUser();
                    else onSignOutAdmin();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[42px] rounded-lg text-xs font-medium border border-indigo-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-indigo-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Log Out</span>
                </button>
              </div>
            ) : (
              <div className="hidden sm:flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleNavClick('login')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[42px] rounded-lg text-xs font-semibold border border-indigo-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-indigo-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>Sign In</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleNavClick('register')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[42px] rounded-lg text-xs font-semibold bg-blue-700 text-white hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Register</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenAdminLogin}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[42px] rounded-lg text-xs font-semibold bg-gradient-to-r from-indigo-900 to-blue-800 text-white hover:from-indigo-950 hover:to-blue-900 dark:from-blue-700 dark:to-indigo-700 dark:hover:from-blue-600 dark:hover:to-indigo-600 shadow-sm shadow-indigo-950/20 transition-all whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>Admin</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setMobileNavOpen((prev) => !prev)}
              aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileNavOpen}
              className="md:hidden inline-flex items-center justify-center w-11 h-11 rounded-lg border border-indigo-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-indigo-50 dark:hover:bg-slate-800 transition-colors"
            >
              {mobileNavOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Responsive Menu */}
        {mobileNavOpen && (
          <div className="md:hidden border-t border-indigo-100 dark:border-slate-800 bg-white dark:bg-[#111827] px-4 py-4 space-y-2">
            <nav aria-label="Mobile Navigation" className="space-y-1">
              <button
                type="button"
                onClick={scrollToTop}
                className="w-full text-left px-3 py-2.5 min-h-[44px] rounded-lg text-sm font-medium bg-indigo-50 text-indigo-800 dark:bg-indigo-500/15 dark:text-indigo-200"
              >
                Home
              </button>
              <button
                type="button"
                onClick={() => handleNavClick('library')}
                className="w-full text-left px-3 py-2.5 min-h-[44px] rounded-lg text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-indigo-50/70 dark:hover:bg-slate-800"
              >
                Vocabulary
              </button>
              <button
                type="button"
                onClick={() => handleNavClick('parts-lessons')}
                className="w-full text-left px-3 py-2.5 min-h-[44px] rounded-lg text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-indigo-50/70 dark:hover:bg-slate-800"
              >
                Parts &amp; Lessons
              </button>
              <button
                type="button"
                onClick={() => handleNavClick('sentence-structures')}
                className="w-full text-left px-3 py-2.5 min-h-[44px] rounded-lg text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-indigo-50/70 dark:hover:bg-slate-800"
              >
                Sentence Structures
              </button>
              <button
                type="button"
                onClick={() => handleNavClick('dashboard')}
                className="w-full text-left px-3 py-2.5 min-h-[44px] rounded-lg text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-indigo-50/70 dark:hover:bg-slate-800"
              >
                Learning Dashboard
              </button>
            </nav>

            <div className="pt-2 border-t border-indigo-100 dark:border-slate-800 space-y-2">
              {isAdmin ? (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleNavClick('admin')}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg text-sm font-semibold bg-gradient-to-r from-blue-700 to-indigo-700 text-white hover:from-blue-800 hover:to-indigo-800"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>Admin Dashboard</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileNavOpen(false);
                      onSignOutAdmin();
                    }}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-lg text-sm font-medium border border-indigo-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>Sign Out</span>
                  </button>
                </div>
              ) : isAuthenticated ? (
                <div className="space-y-2">
                  {userEmail && (
                    <div className="px-3 py-2 rounded-lg bg-indigo-50/70 dark:bg-slate-800/70 text-xs text-slate-700 dark:text-slate-200 truncate">
                      Signed in as <span className="font-semibold">{userEmail}</span>
                    </div>
                  )}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => handleNavClick('dashboard')}
                      className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800"
                    >
                      <span>My Dashboard</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileNavOpen(false);
                        if (onSignOutUser) onSignOutUser();
                        else onSignOutAdmin();
                      }}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-lg text-sm font-medium border border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-300"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>Log Out</span>
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handleNavClick('login')}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] rounded-lg text-sm font-semibold border border-indigo-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                    >
                      <LogIn className="w-4 h-4" />
                      <span>Sign In</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleNavClick('register')}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] rounded-lg text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800"
                    >
                      <UserPlus className="w-4 h-4" />
                      <span>Register</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileNavOpen(false);
                      onOpenAdminLogin();
                    }}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg text-sm font-semibold bg-gradient-to-r from-indigo-900 to-blue-800 text-white hover:from-indigo-950 hover:to-blue-900 dark:from-blue-700 dark:to-indigo-700"
                  >
                    <Lock className="w-4 h-4" />
                    <span>Admin Login</span>
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </header>

      <main className="flex-1">
        {/* Premium Indigo-Royal-Violet Hero Section */}
        <section className="relative overflow-hidden border-b border-indigo-900/20 dark:border-indigo-950 bg-[linear-gradient(135deg,#13163B_0%,#1E3A8A_48%,#3730A3_76%,#5B21B6_100%)] dark:bg-[linear-gradient(135deg,#070B1A_0%,#111E4A_48%,#231C5E_80%,#3B1B6E_100%)] text-white">
          {/* Decorative Ambient Gradient Lighting & Subtle Geometric Grid */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-28 -right-24 w-[420px] h-[420px] rounded-full bg-violet-400/25 dark:bg-violet-500/20 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-32 -left-24 w-[380px] h-[380px] rounded-full bg-cyan-400/20 dark:bg-cyan-500/15 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-[0.07] [background-image:radial-gradient(rgba(255,255,255,0.9)_1px,transparent_1px)] [background-size:24px_24px]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-indigo-950/35 to-transparent"
          />

          <div className="relative max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16 lg:py-20">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
              {/* Hero Proposition Column */}
              <div className="lg:col-span-7 flex flex-col justify-center">
                <p className="text-xs sm:text-sm font-semibold uppercase tracking-[0.09em] text-cyan-200">
                  Saiful&apos;s Vocab · Oxford 3000 Curriculum
                </p>

                <h1 className="mt-3 font-display font-bold text-3xl sm:text-4xl lg:text-[3rem] leading-[1.1] tracking-tight text-white text-balance drop-shadow-sm">
                  Learn Practical English Vocabulary with Clear Bangla Context.
                </h1>

                <p className="mt-4 text-base sm:text-[17px] leading-relaxed text-indigo-100/90 max-w-xl">
                  Study curated 10-word Oxford batches organized into structured Parts and
                  Lessons—complete with natural Bangla meanings, real examples, contextual stories,
                  active flashcards, quizzes, and spaced daily revision.
                </p>

                {/* Primary & Secondary CTAs */}
                <div className="mt-8 flex flex-wrap items-center gap-3.5">
                  <button
                    type="button"
                    onClick={() => onNavigate('library')}
                    className="group inline-flex items-center justify-center gap-2 px-6 py-3 min-h-[48px] rounded-xl text-sm font-semibold bg-white text-indigo-950 hover:bg-cyan-50 shadow-lg shadow-indigo-950/30 transition-all duration-200 hover:-translate-y-0.5 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
                  >
                    <span>Explore Vocabulary</span>
                    <ArrowRight className="w-4 h-4 text-blue-700 transition-transform duration-200 group-hover:translate-x-0.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => onNavigate('dashboard')}
                    className="inline-flex items-center justify-center gap-2 px-6 py-3 min-h-[48px] rounded-xl text-sm font-semibold bg-white/10 text-white border border-white/25 hover:bg-white/20 hover:border-white/40 backdrop-blur-sm transition-all duration-200 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
                  >
                    <span>Open Learning Dashboard</span>
                  </button>
                </div>

                {/* Luminous Curriculum Proof Strip */}
                <div className="mt-10 pt-6 border-t border-white/15 grid grid-cols-2 sm:grid-cols-4 gap-4 sm:gap-0 sm:divide-x divide-white/15">
                  <div className="sm:pr-5">
                    <div className="font-mono-num text-2xl sm:text-[1.7rem] font-bold text-white">
                      {isLoadingData && stats.totalParts === 0 ? '—' : stats.totalParts}
                    </div>
                    <div className="text-xs text-indigo-200/85 mt-0.5">Structured Parts</div>
                  </div>
                  <div className="sm:px-5">
                    <div className="font-mono-num text-2xl sm:text-[1.7rem] font-bold text-white">
                      {isLoadingData && stats.totalLessons === 0 ? '—' : stats.totalLessons}
                    </div>
                    <div className="text-xs text-indigo-200/85 mt-0.5">10-Word Lessons</div>
                  </div>
                  <div className="sm:px-5">
                    <div className="font-mono-num text-2xl sm:text-[1.7rem] font-bold text-cyan-200">
                      {isLoadingData && stats.totalWords === 0 ? '—' : stats.totalWords}
                    </div>
                    <div className="text-xs text-indigo-200/85 mt-0.5">Vocabulary Words</div>
                  </div>
                  <div className="sm:pl-5">
                    <div className="font-mono-num text-2xl sm:text-[1.7rem] font-bold text-white">
                      {isLoadingData && stats.totalStories === 0 ? '—' : stats.totalStories}
                    </div>
                    <div className="text-xs text-indigo-200/85 mt-0.5">Context Stories</div>
                  </div>
                </div>
              </div>

              {/* Hero Right Column: Layered Interactive Word Specimen & Study Stack Visual */}
              <div className="lg:col-span-5 flex relative">
                {/* Soft glow + angled stacked card depth behind main specimen */}
                <div
                  aria-hidden="true"
                  className="hidden sm:block absolute -inset-2 rounded-3xl bg-gradient-to-br from-cyan-400/20 via-blue-400/15 to-violet-400/25 blur-xl pointer-events-none"
                />
                <div
                  aria-hidden="true"
                  className="hidden sm:block absolute inset-x-4 -bottom-2.5 top-4 rounded-2xl bg-indigo-950/45 border border-white/15 rotate-1 pointer-events-none"
                />

                <div className="relative w-full rounded-2xl bg-white/[0.97] dark:bg-[#0F172A]/[0.97] text-slate-900 dark:text-slate-100 border border-white/70 dark:border-indigo-500/30 shadow-2xl shadow-indigo-950/45 overflow-hidden flex flex-col justify-between">
                  {/* Top Gradient Accent Bar */}
                  <div className="h-1.5 w-full bg-gradient-to-r from-blue-600 via-violet-600 to-cyan-500" />

                  <div className="p-6 flex-1 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between gap-2 pb-3 border-b border-indigo-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-semibold uppercase tracking-[0.07em] text-indigo-700 dark:text-cyan-300">
                          Word Specimen
                        </span>
                        <span className="font-mono-num">
                          Lesson {activeSpecimen.lesson.lessonCode}
                          {activeSpecimen.word.partOfSpeech
                            ? ` · ${activeSpecimen.word.partOfSpeech}`
                            : ''}
                          {activeSpecimen.word.cefrLevel
                            ? ` · ${activeSpecimen.word.cefrLevel}`
                            : ''}
                        </span>
                      </div>

                      <div className="mt-5 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h2 className="font-display font-bold text-2xl sm:text-3xl tracking-tight text-slate-900 dark:text-white">
                            {activeSpecimen.word.word}
                          </h2>
                          <p className="mt-1.5 text-base sm:text-lg font-semibold text-blue-700 dark:text-cyan-300 leading-relaxed">
                            {activeSpecimen.word.banglaMeaning}
                          </p>
                        </div>

                        {speechSupported && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleSpeakSpecimen('en-US')}
                              aria-label={`Listen US pronunciation for ${activeSpecimen.word.word}`}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[44px] sm:min-h-[36px] rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap ${
                                speakingAccent === 'en-US'
                                  ? 'border-blue-700 bg-blue-700 text-white'
                                  : 'border-indigo-200 dark:border-slate-700 bg-indigo-50/70 dark:bg-slate-800/80 text-indigo-900 dark:text-slate-100 hover:border-blue-600'
                              }`}
                            >
                              <Volume2 className="w-3.5 h-3.5" />
                              <span>US</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSpeakSpecimen('en-GB')}
                              aria-label={`Listen UK pronunciation for ${activeSpecimen.word.word}`}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[44px] sm:min-h-[36px] rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap ${
                                speakingAccent === 'en-GB'
                                  ? 'border-violet-700 bg-violet-700 text-white'
                                  : 'border-indigo-200 dark:border-slate-700 bg-indigo-50/70 dark:bg-slate-800/80 text-indigo-900 dark:text-slate-100 hover:border-violet-600'
                              }`}
                            >
                              <Volume2 className="w-3.5 h-3.5" />
                              <span>UK</span>
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="mt-5 p-4 rounded-xl bg-gradient-to-br from-[#F4F7FE] to-[#F7F4FE] dark:from-[#151F38] dark:to-[#181736] border border-indigo-100/90 dark:border-indigo-900/50 space-y-2.5">
                        <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-indigo-700 dark:text-indigo-300">
                          Example in Context
                        </div>
                        <p className="text-sm text-slate-800 dark:text-slate-100 leading-relaxed">
                          &ldquo;{activeSpecimen.word.exampleSentence}&rdquo;
                        </p>
                        {activeSpecimen.word.banglaTranslation && (
                          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                            {activeSpecimen.word.banglaTranslation}
                          </p>
                        )}
                      </div>

                      {(activeSpecimen.word.synonyms.length > 0 ||
                        activeSpecimen.word.antonyms.length > 0) && (
                        <div className="mt-4 space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                          {activeSpecimen.word.synonyms.length > 0 && (
                            <p className="leading-relaxed">
                              <span className="font-semibold text-slate-900 dark:text-slate-100">
                                Synonyms:{' '}
                              </span>
                              {activeSpecimen.word.synonyms
                                .slice(0, 3)
                                .map((s) => (s.meaning ? `${s.term} (${s.meaning})` : s.term))
                                .join(' · ')}
                            </p>
                          )}
                          {activeSpecimen.word.antonyms.length > 0 && (
                            <p className="leading-relaxed">
                              <span className="font-semibold text-slate-900 dark:text-slate-100">
                                Antonyms:{' '}
                              </span>
                              {activeSpecimen.word.antonyms
                                .slice(0, 2)
                                .map((a) => (a.meaning ? `${a.term} (${a.meaning})` : a.term))
                                .join(' · ')}
                            </p>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="mt-6 pt-4 border-t border-indigo-100 dark:border-slate-800 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setSpecimenIndex(
                              (prev) =>
                                (prev - 1 + specimenEntries.length) % specimenEntries.length
                            )
                          }
                          aria-label="Previous preview word"
                          className="inline-flex items-center justify-center w-11 h-11 sm:w-9 sm:h-9 rounded-lg border border-indigo-200/80 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-indigo-50 dark:hover:bg-slate-700 transition-colors"
                        >
                          <ArrowLeft className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setSpecimenIndex((prev) => (prev + 1) % specimenEntries.length)
                          }
                          aria-label="Next preview word"
                          className="inline-flex items-center justify-center w-11 h-11 sm:w-9 sm:h-9 rounded-lg border border-indigo-200/80 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-indigo-50 dark:hover:bg-slate-700 transition-colors"
                        >
                          <ArrowRight className="w-4 h-4" />
                        </button>
                        <span className="ml-1.5 text-xs font-mono-num text-slate-500 dark:text-slate-400">
                          {safeSpecimenIndex + 1} / {specimenEntries.length}
                        </span>
                      </div>

                      {activeSpecimen.isLive ? (
                        <button
                          type="button"
                          onClick={() => onOpenLesson(activeSpecimen.lesson.id)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 dark:text-cyan-300 hover:underline whitespace-nowrap shrink-0"
                        >
                          <span>Study Lesson {activeSpecimen.lesson.lessonCode}</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onNavigate('parts-lessons')}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 dark:text-cyan-300 hover:underline whitespace-nowrap shrink-0"
                        >
                          <span>Browse All Lessons</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Section 2: Connected 5-Step Learning Journey (Soft Indigo-Slate Tinted Canvas) */}
        <section className="relative overflow-hidden bg-gradient-to-b from-[#EAEFFA] via-[#F2F5FC] to-[#ECEFF9] dark:from-[#0B1120] dark:via-[#0F172A] dark:to-[#0B1120]">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 left-1/4 w-80 h-80 rounded-full bg-blue-400/10 dark:bg-blue-500/10 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-24 right-1/5 w-80 h-80 rounded-full bg-violet-400/10 dark:bg-violet-500/10 blur-3xl"
          />

          <div className="relative max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-16">
            <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
              <div className="max-w-2xl">
                <p className="text-xs font-semibold uppercase tracking-[0.09em] text-indigo-700 dark:text-cyan-300">
                  Learning Method
                </p>
                <h2 className="mt-1.5 font-display font-bold text-2xl sm:text-3xl tracking-tight text-slate-900 dark:text-white text-balance">
                  A Clear Five-Step Learning Flow
                </h2>
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-300 max-w-md leading-relaxed">
                Every word follows a connected cycle from structured Part milestones to active
                recall and spaced long-term retention.
              </p>
            </div>

            {/* Connected Horizontal Progression on Desktop + Vertical Spine on Mobile */}
            <div className="relative mt-10">
              {/* Desktop horizontal connector line */}
              <div
                aria-hidden="true"
                className="hidden lg:block absolute top-11 left-12 right-12 h-0.5 bg-gradient-to-r from-blue-600 via-violet-500 to-cyan-500 opacity-35 dark:opacity-50"
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 sm:gap-5 relative">
                {journeySteps.map((item, idx) => {
                  const Icon = item.icon;
                  const accent = JOURNEY_ACCENTS[item.tone];
                  return (
                    <div
                      key={item.step}
                      className={`relative rounded-2xl bg-white/95 dark:bg-[#111827]/95 border border-indigo-100/90 dark:border-slate-800 shadow-sm hover:shadow-md transition-all duration-200 hover:-translate-y-0.5 overflow-hidden flex flex-col ${accent.cardHover}`}
                    >
                      <div className={`h-1 w-full bg-gradient-to-r ${accent.bar}`} />

                      <div className="p-5 flex-1 flex flex-col">
                        <div className="flex items-center justify-between gap-2">
                          <div
                            className={`w-10 h-10 rounded-xl flex items-center justify-center shadow-md ${accent.nodeBg}`}
                          >
                            <Icon className="w-4 h-4" />
                          </div>
                          <span
                            className={`font-mono-num text-xs font-bold tracking-wider ${accent.stepText}`}
                          >
                            {item.step}
                          </span>
                        </div>

                        <h3 className="mt-4 font-display font-bold text-base text-slate-900 dark:text-white flex items-center gap-1.5">
                          <span>{item.title}</span>
                          {idx < journeySteps.length - 1 && (
                            <ArrowRight
                              aria-hidden="true"
                              className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 hidden lg:inline-block"
                            />
                          )}
                        </h3>
                        <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                          {item.description}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Section 3: Core Curriculum & Dictionary Visual Showcase (Clean Neutral Mist Layer) */}
        <section className="border-y border-indigo-100/80 dark:border-slate-800/80 bg-[#F8FAFC] dark:bg-[#0D1426]">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-16 space-y-10">
            <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
              <div className="max-w-2xl">
                <p className="text-xs font-semibold uppercase tracking-[0.09em] text-blue-700 dark:text-blue-400">
                  Curriculum Architecture
                </p>
                <h2 className="mt-1.5 font-display font-bold text-2xl sm:text-3xl tracking-tight text-slate-900 dark:text-white text-balance">
                  Two Pillars: Guided Lessons &amp; Instant Reference
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('dashboard')}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-blue-700 dark:text-cyan-300 hover:underline whitespace-nowrap shrink-0"
              >
                <span>Go to Learning Dashboard</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              {/* Feature Identity 1: Blue-Indigo Curriculum Map */}
              <div className="lg:col-span-6 rounded-2xl bg-gradient-to-br from-[#EEF4FF] via-white to-[#F2F0FF] dark:from-[#101C3A] dark:via-[#111827] dark:to-[#171738] border border-blue-200/80 dark:border-indigo-900/60 shadow-sm p-6 sm:p-7 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-[0.08em] text-blue-700 dark:text-blue-300">
                      Core Curriculum
                    </span>
                    <div className="w-8 h-8 rounded-lg bg-blue-600/10 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300 flex items-center justify-center">
                      <Layers className="w-4 h-4" />
                    </div>
                  </div>

                  <h3 className="mt-3 font-display font-bold text-xl text-slate-900 dark:text-white">
                    Structured Parts &amp; 10-Word Lessons
                  </h3>
                  <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    Follow numbered lessons in sequence. Each lesson pairs 10 curated words with a
                    short English story, Bangla summary, and word-by-word story review.
                  </p>

                  {/* Visual Curriculum Illustration / Live Part Breakdown */}
                  <div className="mt-6 rounded-xl bg-white/90 dark:bg-[#0B1120]/85 border border-blue-100 dark:border-slate-800 p-4 space-y-3">
                    {stats.previewParts.length > 0 ? (
                      stats.previewParts.map((part, i) => {
                        const widths = ['w-[92%]', 'w-[78%]', 'w-[68%]', 'w-[58%]'];
                        const barColors = [
                          'from-blue-600 to-indigo-600',
                          'from-indigo-600 to-violet-600',
                          'from-blue-500 to-cyan-500',
                          'from-violet-600 to-indigo-600',
                        ];
                        return (
                          <div key={part.partNumber} className="space-y-1.5">
                            <div className="flex items-center justify-between gap-3 text-xs">
                              <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                                Part {part.partNumber}
                                {part.title && part.title !== `Part ${part.partNumber}`
                                  ? ` — ${part.title}`
                                  : ''}
                              </span>
                              <span className="font-mono-num text-slate-500 dark:text-slate-400 shrink-0">
                                {part.lessons.length} lessons · {part.totalWords} words
                              </span>
                            </div>
                            <div className="h-1.5 rounded-full bg-indigo-100 dark:bg-slate-800 overflow-hidden">
                              <div
                                className={`h-full rounded-full bg-gradient-to-r ${
                                  barColors[i % barColors.length]
                                } ${widths[i % widths.length]}`}
                              />
                            </div>
                          </div>
                        );
                      })
                    ) : (
                      <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 py-2">
                        <Compass className="w-4 h-4 text-blue-600" />
                        <span>Curated Parts and 10-word lessons appear here automatically.</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="mt-6 pt-4 border-t border-blue-100/80 dark:border-slate-800/80">
                  <button
                    type="button"
                    onClick={() => onNavigate('parts-lessons')}
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-blue-700 dark:text-blue-300 hover:underline whitespace-nowrap"
                  >
                    <span>Browse Parts &amp; Lessons</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Feature Identity 2: Violet-Cyan Dictionary & Bilingual Context Visual */}
              <div className="lg:col-span-6 rounded-2xl bg-gradient-to-br from-[#F3EEFF] via-white to-[#ECFAFE] dark:from-[#1B1539] dark:via-[#111827] dark:to-[#0C2236] border border-violet-200/80 dark:border-violet-900/60 shadow-sm p-6 sm:p-7 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-[0.08em] text-violet-700 dark:text-cyan-300">
                      Reference Dictionary
                    </span>
                    <div className="w-8 h-8 rounded-lg bg-violet-600/10 dark:bg-violet-500/20 text-violet-700 dark:text-violet-300 flex items-center justify-center">
                      <BookMarked className="w-4 h-4" />
                    </div>
                  </div>

                  <h3 className="mt-3 font-display font-bold text-xl text-slate-900 dark:text-white">
                    Dictionary-Style Vocabulary Library
                  </h3>
                  <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    Look up any word with instant search across English headwords, Bangla meanings,
                    synonyms, and antonyms—complete with A–Z indexing, US/UK pronunciation, and
                    lesson jump links.
                  </p>

                  {/* Custom Bespoke SVG + Bilingual Study Visual */}
                  <div className="mt-6 rounded-xl bg-white/90 dark:bg-[#0B1120]/85 border border-violet-100 dark:border-slate-800 p-4">
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
                      <div className="sm:col-span-5 flex items-center justify-center">
                        <svg
                          viewBox="0 0 180 124"
                          fill="none"
                          xmlns="http://www.w3.org/2000/svg"
                          className="w-full max-w-[180px] h-auto"
                          aria-hidden="true"
                        >
                          <defs>
                            <linearGradient id="svBookGrad" x1="0" y1="0" x2="180" y2="124" gradientUnits="userSpaceOnUse">
                              <stop offset="0%" stopColor="#4338CA" />
                              <stop offset="55%" stopColor="#6D28D9" />
                              <stop offset="100%" stopColor="#0891B2" />
                            </linearGradient>
                          </defs>
                          <rect x="8" y="10" width="164" height="104" rx="14" fill="url(#svBookGrad)" fillOpacity="0.12" />
                          {/* Left Dictionary Page */}
                          <rect x="24" y="22" width="64" height="80" rx="8" fill="#FFFFFF" className="dark:fill-slate-900" stroke="#C7D2FE" strokeWidth="1.5" />
                          <rect x="33" y="34" width="32" height="6" rx="3" fill="#4338CA" />
                          <rect x="33" y="46" width="46" height="4" rx="2" fill="#94A3B8" fillOpacity="0.55" />
                          <rect x="33" y="55" width="40" height="4" rx="2" fill="#94A3B8" fillOpacity="0.4" />
                          <rect x="33" y="69" width="28" height="5" rx="2.5" fill="#7C3AED" fillOpacity="0.85" />
                          <rect x="33" y="79" width="44" height="4" rx="2" fill="#94A3B8" fillOpacity="0.45" />
                          {/* Right Audio & Bangla Bridge Page */}
                          <rect x="92" y="22" width="64" height="80" rx="8" fill="#FFFFFF" className="dark:fill-slate-900" stroke="#A5F3FC" strokeWidth="1.5" />
                          <circle cx="110" cy="42" r="10" fill="#0891B2" fillOpacity="0.16" />
                          <path d="M107 39V45M111 37V47M115 40V44" stroke="#0891B2" strokeWidth="1.8" strokeLinecap="round" />
                          <rect x="125" y="38" width="22" height="4" rx="2" fill="#0891B2" />
                          <rect x="125" y="45" width="16" height="3.5" rx="1.75" fill="#94A3B8" fillOpacity="0.5" />
                          <rect x="102" y="64" width="44" height="10" rx="5" fill="#4F46E5" fillOpacity="0.14" />
                          <rect x="108" y="67.5" width="32" height="3" rx="1.5" fill="#4F46E5" />
                          <rect x="102" y="81" width="38" height="4" rx="2" fill="#94A3B8" fillOpacity="0.45" />
                        </svg>
                      </div>

                      <div className="sm:col-span-7 grid grid-cols-1 gap-3 text-xs">
                        <div className="p-2.5 rounded-lg bg-violet-50/70 dark:bg-violet-950/30 border border-violet-100 dark:border-violet-900/40">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            Bilingual Entries &amp; Nuance
                          </div>
                          <p className="mt-0.5 text-slate-600 dark:text-slate-300">
                            English headwords paired with natural Bangla context, synonyms, and
                            antonyms.
                          </p>
                        </div>
                        <div className="p-2.5 rounded-lg bg-cyan-50/70 dark:bg-cyan-950/30 border border-cyan-100 dark:border-cyan-900/40">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            US &amp; UK Speech Audio
                          </div>
                          <p className="mt-0.5 text-slate-600 dark:text-slate-300">
                            Instant native pronunciation and A–Z index filtering across all lessons.
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-6 pt-4 border-t border-violet-100/80 dark:border-slate-800/80">
                  <button
                    type="button"
                    onClick={() => onNavigate('library')}
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-violet-700 dark:text-cyan-300 hover:underline whitespace-nowrap"
                  >
                    <span>Open Vocabulary Library</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Section 4: Interactive Study Workspace (Soft Tinted Indigo-Violet-Cyan Surface) */}
        <section className="relative overflow-hidden bg-gradient-to-b from-[#ECEFFA] via-[#F2EFFB] to-[#EDF4FC] dark:from-[#090F1E] dark:via-[#12152E] dark:to-[#0A1120]">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-16 -right-24 w-96 h-96 rounded-full bg-cyan-400/10 dark:bg-cyan-500/10 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-10 -left-24 w-96 h-96 rounded-full bg-indigo-400/10 dark:bg-violet-500/10 blur-3xl"
          />

          <div className="relative max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-16 space-y-10">
            <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
              <div className="max-w-2xl">
                <p className="text-xs font-semibold uppercase tracking-[0.09em] text-violet-700 dark:text-cyan-300">
                  Study Workspace
                </p>
                <h2 className="mt-1.5 font-display font-bold text-2xl sm:text-3xl tracking-tight text-slate-900 dark:text-white text-balance">
                  Everything Built to Help You Remember Words
                </h2>
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-300 max-w-md leading-relaxed">
                Switch effortlessly between active flashcards, multi-format quizzes, reading stories,
                and daily spaced revision.
              </p>
            </div>

            {/* Distinct 3x2 Interactive Tool Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {studyModules.map((mod) => {
                const Icon = mod.icon;
                const accent = MODULE_ACCENTS[mod.tone];
                return (
                  <button
                    key={mod.page}
                    type="button"
                    onClick={() => onNavigate(mod.page)}
                    className={`group rounded-2xl bg-white/95 dark:bg-[#111827]/95 border border-indigo-100/90 dark:border-slate-800 shadow-sm hover:shadow-lg transition-all duration-200 hover:-translate-y-0.5 p-6 text-left flex flex-col justify-between ${accent.cardHover}`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-3">
                        <div
                          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${accent.iconWrap}`}
                        >
                          <Icon className="w-5 h-5" />
                        </div>
                        <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-indigo-700 dark:group-hover:text-cyan-300 transition-transform duration-200 group-hover:translate-x-0.5" />
                      </div>

                      <h3 className="mt-4 font-display font-bold text-base sm:text-lg text-slate-900 dark:text-white group-hover:text-indigo-800 dark:group-hover:text-cyan-300 transition-colors">
                        {mod.title}
                      </h3>
                      <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                        {mod.description}
                      </p>
                    </div>

                    <div className={`mt-5 pt-3 border-t border-indigo-50 dark:border-slate-800/80 text-xs font-semibold ${accent.actionText}`}>
                      {mod.actionLabel}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Phase 3 Interactive Module & Upcoming Platform Addition */}
            <div className="rounded-2xl border border-indigo-200/70 dark:border-slate-800 bg-white/75 dark:bg-[#111827]/75 backdrop-blur-sm p-6 sm:p-7">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-indigo-600/15 to-violet-600/15 text-indigo-700 dark:text-violet-300 flex items-center justify-center shrink-0 mt-0.5">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-display font-bold text-sm sm:text-base text-slate-900 dark:text-white">
                      Sentence Fluency &amp; Upcoming Modules
                    </h3>
                    <p className="mt-0.5 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                      Practice real English sentence patterns with Bangla explanations, plus upcoming studio features.
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                <button
                  type="button"
                  onClick={() => onNavigate('sentence-structures')}
                  className="text-left rounded-xl border border-indigo-200/90 dark:border-indigo-900/60 bg-white dark:bg-[#0B1120]/90 px-4 py-3.5 hover:border-blue-600 dark:hover:border-blue-500 transition-colors group"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-700 dark:group-hover:text-cyan-300">
                      <TextQuote className="w-4 h-4 text-blue-700 dark:text-cyan-300" />
                      <span>Sentence Structures</span>
                    </span>
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 dark:text-cyan-300">
                      <span>Open Module</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    Organized spoken and written English sentence patterns with Bangla explanations and interactive practice.
                  </p>
                </button>

                <div className="rounded-xl border border-cyan-100/90 dark:border-slate-800 bg-white dark:bg-[#0B1120]/90 px-4 py-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      AI Practice Studio
                    </span>
                    <span className="text-xs font-medium text-cyan-700 dark:text-cyan-400">
                      Coming Soon
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    Guided conversation and sentence-building practice using words from your lessons.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Section 5: Final Call to Action Banner (Rich Royal-Indigo Gradient Card) */}
        <section className="bg-[#F8FAFC] dark:bg-[#0B1120] border-t border-indigo-100/70 dark:border-slate-800/80 py-14 sm:py-16">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="relative overflow-hidden rounded-2xl bg-[linear-gradient(135deg,#1E1B4B_0%,#1D4ED8_55%,#4F46E5_100%)] dark:bg-[linear-gradient(135deg,#0F172A_0%,#1E3A8A_55%,#3B1F7A_100%)] text-white p-7 sm:p-10 shadow-xl shadow-indigo-950/20 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-20 -right-16 w-72 h-72 rounded-full bg-cyan-400/20 blur-3xl"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -bottom-24 left-1/3 w-72 h-72 rounded-full bg-violet-400/20 blur-3xl"
              />

              <div className="relative max-w-xl">
                <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.08em] text-cyan-200">
                  <BookOpen className="w-4 h-4" />
                  <span>Ready to Start Studying</span>
                </div>
                <h2 className="mt-2 font-display font-bold text-2xl sm:text-3xl tracking-tight text-white text-balance">
                  Start Your Next 10-Word Lesson Today.
                </h2>
                <p className="mt-2 text-sm sm:text-base text-indigo-100/90 leading-relaxed">
                  Open the Vocabulary Library to look up any word, or step directly into your
                  Learning Dashboard to track lessons, flashcards, and daily revision.
                </p>
              </div>

              <div className="relative flex flex-wrap items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => onNavigate('library')}
                  className="group inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[46px] rounded-xl text-sm font-semibold bg-white text-indigo-950 hover:bg-cyan-50 shadow-md transition-all whitespace-nowrap shrink-0"
                >
                  <span>Explore Vocabulary</span>
                  <ArrowRight className="w-4 h-4 text-blue-700 transition-transform group-hover:translate-x-0.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('dashboard')}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[46px] rounded-xl text-sm font-semibold bg-white/10 border border-white/25 text-white hover:bg-white/20 backdrop-blur-sm transition-colors whitespace-nowrap shrink-0"
                >
                  <span>Open Learning Dashboard</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Grounded Editorial Footer */}
      <footer className="border-t border-indigo-100/90 dark:border-slate-800 bg-[#EEF2FA] dark:bg-[#080D1A]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-6">
          <div className="space-y-1.5">
            <BrandLogo size="sm" />
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Practical English vocabulary lessons with Bangla meanings, stories, and spaced
              revision.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-xs font-medium text-slate-600 dark:text-slate-300">
            <button
              type="button"
              onClick={scrollToTop}
              className="min-h-[40px] inline-flex items-center hover:text-indigo-800 dark:hover:text-white whitespace-nowrap"
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => onNavigate('library')}
              className="min-h-[40px] inline-flex items-center hover:text-indigo-800 dark:hover:text-white whitespace-nowrap"
            >
              Vocabulary
            </button>
            <button
              type="button"
              onClick={() => onNavigate('parts-lessons')}
              className="min-h-[40px] inline-flex items-center hover:text-indigo-800 dark:hover:text-white whitespace-nowrap"
            >
              Parts &amp; Lessons
            </button>
            <button
              type="button"
              onClick={() => onNavigate('sentence-structures')}
              className="min-h-[40px] inline-flex items-center hover:text-indigo-800 dark:hover:text-white whitespace-nowrap"
            >
              Sentence Structures
            </button>
            <button
              type="button"
              onClick={() => onNavigate('dashboard')}
              className="min-h-[40px] inline-flex items-center hover:text-indigo-800 dark:hover:text-white whitespace-nowrap"
            >
              Learning Dashboard
            </button>
            {isAdmin ? (
              <button
                type="button"
                onClick={() => onNavigate('admin')}
                title={adminEmail ? `Signed in as ${adminEmail}` : 'Admin Dashboard'}
                className="min-h-[40px] inline-flex items-center hover:text-indigo-800 dark:hover:text-white whitespace-nowrap"
              >
                Admin Dashboard
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenAdminLogin}
                className="min-h-[40px] inline-flex items-center hover:text-indigo-800 dark:hover:text-white whitespace-nowrap"
              >
                Admin Login
              </button>
            )}
          </div>
        </div>
        <div className="border-t border-indigo-200/60 dark:border-slate-800/80">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-3 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center justify-between gap-2">
            <span>&copy; {new Date().getFullYear()} Saiful&apos;s Vocab</span>
            <span>Learn Words. Build Fluency.</span>
          </div>
        </div>
      </footer>
    </div>
  );
};
