import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogIn,
  Mail,
  RefreshCw,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { AppPage } from '../types/vocab';
import { BrandLogo } from '../components/BrandLogo';
import { getAuthRememberMePreference } from '../lib/supabaseClient';
import {
  AuthRateLimitError,
  completePasswordReset,
  loadSignupCooldown,
  loginUserAccount,
  registerUserAccount,
  requestPasswordReset,
  resendSignupConfirmation,
  signInWithGoogleAccountPopup,
  validateEmailFormat,
  validatePasswordConfirmation,
  validatePasswordStrength,
} from '../services/supabaseAuthService';

interface AuthShellProps {
  title: string;
  subtitle: string;
  badge: string;
  onNavigate: (page: AppPage) => void;
  children: React.ReactNode;
}

const AuthShell: React.FC<AuthShellProps> = ({
  title,
  subtitle,
  badge,
  onNavigate,
  children,
}) => (
  <div className="min-h-screen flex flex-col bg-[#F7F7F4] dark:bg-[#0B1120] text-slate-900 dark:text-slate-100">
    <header className="border-b border-stone-200/90 dark:border-slate-800 bg-white/90 dark:bg-[#111827]/90 backdrop-blur-md">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => onNavigate('landing')}
          className="inline-flex items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 rounded-lg"
        >
          <BrandLogo size="sm" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('landing')}
          className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] sm:min-h-[40px] rounded-lg text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-stone-100 dark:hover:bg-slate-800 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Home</span>
        </button>
      </div>
    </header>

    <main className="flex-1 flex items-center justify-center px-3.5 py-8 sm:px-6 sm:py-12">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 shadow-sm p-5 sm:p-8 space-y-5">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-blue-700 dark:text-blue-400">
            <KeyRound className="w-3.5 h-3.5" />
            <span>{badge}</span>
          </div>
          <h1 className="font-display font-bold text-2xl tracking-tight text-slate-900 dark:text-slate-100">
            {title}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">{subtitle}</p>
        </div>

        {children}
      </div>
    </main>
  </div>
);

function SupabaseUnavailableNotice({ configError }: { configError?: string | null }) {
  return (
    <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 p-4 text-xs sm:text-sm text-amber-800 dark:text-amber-300 space-y-1.5">
      <div className="flex items-center gap-2 font-semibold">
        <AlertCircle className="w-4 h-4 shrink-0" />
        <span>Authentication Not Configured</span>
      </div>
      <p className="leading-relaxed">
        {configError ||
          'Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to your environment variables to enable user registration and sign in.'}
      </p>
    </div>
  );
}

function getRemainingCooldownSeconds(): number {
  const existing = loadSignupCooldown();
  if (!existing) return 0;
  return Math.max(0, Math.ceil((existing.untilMs - Date.now()) / 1000));
}

const OfficialGoogleLogo: React.FC = () => (
  <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
    />
    <path
      fill="#FBBC05"
      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
    />
    <path
      fill="#EA4335"
      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
    />
  </svg>
);

const GoogleSignInButton: React.FC<{
  loading: boolean;
  disabled: boolean;
  onClick: () => void;
}> = ({ loading, disabled, onClick }) => (
  <div className="space-y-4">
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="w-full inline-flex items-center justify-center gap-3 px-4 py-2.5 min-h-[46px] rounded-xl text-sm font-semibold bg-white dark:bg-[#0B1120] border border-stone-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-stone-50 dark:hover:bg-slate-800/90 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 disabled:opacity-60 transition-all shadow-xs"
    >
      {loading ? (
        <RefreshCw className="w-4 h-4 animate-spin text-blue-700 dark:text-blue-400 shrink-0" />
      ) : (
        <OfficialGoogleLogo />
      )}
      <span>{loading ? 'Connecting to Google...' : 'Continue with Google'}</span>
    </button>

    <div className="relative flex items-center py-0.5" aria-hidden="true">
      <div className="flex-grow border-t border-stone-200 dark:border-slate-800" />
      <span className="shrink-0 mx-3 text-[11px] font-medium uppercase tracking-[0.08em] text-slate-400 dark:text-slate-500">
        or continue with email
      </span>
      <div className="flex-grow border-t border-stone-200 dark:border-slate-800" />
    </div>
  </div>
);

// ---------------------------------------------------------------------------
// 1. User Login View (with Remember Me, Forgot Password, & Resend Verification)
// ---------------------------------------------------------------------------
export interface LoginBannerNotice {
  type: 'info' | 'error' | 'success';
  message: string;
}

interface LoginViewProps {
  configured: boolean;
  configError?: string | null;
  redirectNotice?: string | null;
  authBanner?: LoginBannerNotice | null;
  onClearAuthBanner?: () => void;
  onNavigate: (page: AppPage) => void;
  onLoginSuccess: () => Promise<void> | void;
  onOpenAdminLogin: () => void;
}

export const LoginView: React.FC<LoginViewProps> = ({
  configured,
  configError,
  redirectNotice,
  authBanner,
  onClearAuthBanner,
  onNavigate,
  onLoginSuccess,
  onOpenAdminLogin,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState<boolean>(() => getAuthRememberMePreference());
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [googleNotice, setGoogleNotice] = useState<string | null>(null);
  const [unconfirmedEmail, setUnconfirmedEmail] = useState<string | null>(null);
  const [resendMessage, setResendMessage] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState<number>(() => getRemainingCooldownSeconds());
  const submitLockRef = useRef(false);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSeconds(getRemainingCooldownSeconds());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  const handleGoogleLogin = async () => {
    if (submitting || googleSubmitting || submitLockRef.current) return;
    setError(null);
    setGoogleNotice(null);
    setResendMessage(null);
    setUnconfirmedEmail(null);
    onClearAuthBanner?.();

    submitLockRef.current = true;
    setGoogleSubmitting(true);
    try {
      const outcome = await signInWithGoogleAccountPopup({ rememberMe });
      if (outcome.status === 'signed_in') {
        await onLoginSuccess();
      } else if (outcome.status === 'cancelled') {
        setGoogleNotice(outcome.message);
      }
      // If status === 'redirecting', browser navigates to OAuth provider automatically
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in with Google right now.');
    } finally {
      submitLockRef.current = false;
      setGoogleSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || googleSubmitting || submitLockRef.current) return;
    setError(null);
    setGoogleNotice(null);
    setResendMessage(null);
    setUnconfirmedEmail(null);
    onClearAuthBanner?.();

    const emailErr = validateEmailFormat(email);
    if (emailErr) {
      setError(emailErr);
      return;
    }
    if (!password) {
      setError('Please enter your password.');
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      await loginUserAccount(email, password, rememberMe);
      setPassword('');
      await onLoginSuccess();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to sign in.';
      setError(msg);
      if (msg.toLowerCase().includes('not been verified')) {
        setUnconfirmedEmail(email.trim().toLowerCase());
      }
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleResendFromLogin = async () => {
    const targetEmail = (unconfirmedEmail || email).trim();
    if (!targetEmail || resending || cooldownSeconds > 0) return;
    setResendMessage(null);
    setResending(true);
    try {
      const res = await resendSignupConfirmation(targetEmail);
      setResendMessage(res.message);
      setCooldownSeconds(res.cooldownSeconds);
    } catch (err) {
      if (err instanceof AuthRateLimitError) {
        setCooldownSeconds(err.retryAfterSeconds);
      }
      setError(err instanceof Error ? err.message : 'Unable to resend verification email.');
    } finally {
      setResending(false);
    }
  };

  return (
    <AuthShell
      badge="Learner Account"
      title="Welcome Back"
      subtitle="Sign in with Google or your email and password to continue learning on Saiful’s Vocab."
      onNavigate={onNavigate}
    >
      {!configured ? (
        <SupabaseUnavailableNotice configError={configError} />
      ) : (
        <div className="space-y-4">
          {authBanner && !error && (
            <div
              role={authBanner.type === 'error' ? 'alert' : 'status'}
              className={
                authBanner.type === 'error'
                  ? 'flex items-start gap-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 p-3 text-xs sm:text-sm text-rose-700 dark:text-rose-300'
                  : authBanner.type === 'success'
                    ? 'flex items-start gap-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-900/60 p-3 text-xs sm:text-sm text-emerald-800 dark:text-emerald-200'
                    : 'flex items-start gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 p-3 text-xs sm:text-sm text-amber-800 dark:text-amber-200'
              }
            >
              {authBanner.type === 'error' ? (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              ) : authBanner.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <Clock className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{authBanner.message}</span>
            </div>
          )}

          {redirectNotice && !error && !authBanner && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/60 p-3 text-xs sm:text-sm text-blue-800 dark:text-blue-200"
            >
              <Lock className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{redirectNotice}</span>
            </div>
          )}

          {googleNotice && !error && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 p-3 text-xs sm:text-sm text-amber-800 dark:text-amber-200"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{googleNotice}</span>
            </div>
          )}

          {resendMessage && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-900/60 p-3 text-xs sm:text-sm text-emerald-800 dark:text-emerald-200"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{resendMessage}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 p-3 text-xs sm:text-sm text-rose-700 dark:text-rose-300 space-y-2"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
              {unconfirmedEmail && (
                <button
                  type="button"
                  disabled={resending || cooldownSeconds > 0}
                  onClick={() => void handleResendFromLogin()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg text-xs font-semibold bg-rose-700 text-white hover:bg-rose-800 disabled:opacity-60 transition-colors"
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>
                    {resending
                      ? 'Sending Verification Email...'
                      : cooldownSeconds > 0
                        ? `Resend available in ${cooldownSeconds}s`
                        : 'Resend Verification Email'}
                  </span>
                </button>
              )}
            </div>
          )}

          <GoogleSignInButton
            loading={googleSubmitting}
            disabled={submitting || googleSubmitting}
            onClick={() => void handleGoogleLogin()}
          />

          <form onSubmit={handleSubmit} noValidate className="space-y-4">

          <div>
            <label
              htmlFor="login-email"
              className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
            >
              Email Address
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="login-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full pl-10 pr-3.5 py-2.5 min-h-[44px] rounded-xl bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="login-password"
                className="block text-xs font-medium text-slate-600 dark:text-slate-300"
              >
                Password
              </label>
              <button
                type="button"
                onClick={() => onNavigate('forgot-password')}
                className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline py-1 min-h-[32px]"
              >
                Forgot Password?
              </button>
            </div>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full pl-10 pr-11 py-2.5 min-h-[44px] rounded-xl bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <label className="flex items-center gap-2.5 min-h-[44px] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
              className="w-4 h-4 rounded border-stone-300 dark:border-slate-700 text-blue-700 focus:ring-blue-700"
            />
            <span className="text-xs sm:text-sm text-slate-700 dark:text-slate-300">
              Remember Me{' '}
              <span className="text-slate-400 dark:text-slate-500">
                ({rememberMe ? 'up to 30 days across restarts' : 'this browser session only'})
              </span>
            </span>
          </label>

          <button
            type="submit"
            disabled={submitting || googleSubmitting}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-60 transition-colors"
          >
            <LogIn className="w-4 h-4" />
            <span>{submitting ? 'Signing In...' : 'Sign In'}</span>
          </button>
        </form>
        </div>
      )}

      <div className="pt-4 border-t border-stone-200/80 dark:border-slate-800 space-y-3 text-center">
        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
          Don&apos;t have an account yet?{' '}
          <button
            type="button"
            onClick={() => onNavigate('register')}
            className="font-semibold text-blue-700 dark:text-blue-400 hover:underline py-1"
          >
            Create Account
          </button>
        </p>

        <button
          type="button"
          onClick={onOpenAdminLogin}
          className="inline-flex items-center justify-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 min-h-[40px] px-3"
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>Administrator? Use Protected Admin Login</span>
        </button>
      </div>
    </AuthShell>
  );
};

// ---------------------------------------------------------------------------
// 2. Regular User Registration View (Duplicate-Guard + Cooldown + Resend)
// ---------------------------------------------------------------------------
interface RegisterViewProps {
  configured: boolean;
  configError?: string | null;
  onNavigate: (page: AppPage) => void;
  onRegisterSignedIn: () => Promise<void> | void;
}

export const RegisterView: React.FC<RegisterViewProps> = ({
  configured,
  configError,
  onNavigate,
  onRegisterSignedIn,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [googleNotice, setGoogleNotice] = useState<string | null>(null);
  const [verificationSuccess, setVerificationSuccess] = useState<string | null>(null);
  const [registeredEmail, setRegisteredEmail] = useState<string | null>(null);
  const [resendSuccess, setResendSuccess] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState<number>(() => getRemainingCooldownSeconds());
  const submitLockRef = useRef(false);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSeconds(getRemainingCooldownSeconds());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  const passwordRules = useMemo(
    () => ({
      minLen: password.length >= 8,
      hasLetter: /[A-Za-z]/.test(password),
      hasDigit: /[0-9]/.test(password),
      matches: Boolean(password) && password === confirmPassword,
    }),
    [password, confirmPassword]
  );

  const handleGoogleRegister = async () => {
    if (submitting || googleSubmitting || submitLockRef.current) return;
    setError(null);
    setGoogleNotice(null);
    setResendSuccess(null);

    submitLockRef.current = true;
    setGoogleSubmitting(true);
    try {
      const outcome = await signInWithGoogleAccountPopup({
        rememberMe: getAuthRememberMePreference(),
      });
      if (outcome.status === 'signed_in') {
        await onRegisterSignedIn();
      } else if (outcome.status === 'cancelled') {
        setGoogleNotice(outcome.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to continue with Google right now.');
    } finally {
      submitLockRef.current = false;
      setGoogleSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || googleSubmitting || submitLockRef.current || cooldownSeconds > 0) return;
    setError(null);
    setGoogleNotice(null);
    setVerificationSuccess(null);
    setResendSuccess(null);

    const emailErr = validateEmailFormat(email);
    if (emailErr) {
      setError(emailErr);
      return;
    }
    const pwErr = validatePasswordStrength(password);
    if (pwErr) {
      setError(pwErr);
      return;
    }
    const confirmErr = validatePasswordConfirmation(password, confirmPassword);
    if (confirmErr) {
      setError(confirmErr);
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const result = await registerUserAccount(email, password, confirmPassword);
      setPassword('');
      setConfirmPassword('');
      if (result.status === 'signed_in') {
        await onRegisterSignedIn();
      } else {
        setRegisteredEmail(result.email);
        setVerificationSuccess(result.message);
        setCooldownSeconds(getRemainingCooldownSeconds() || 60);
      }
    } catch (err) {
      if (err instanceof AuthRateLimitError) {
        setCooldownSeconds(err.retryAfterSeconds);
      }
      setError(err instanceof Error ? err.message : 'Unable to create account.');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleResendConfirmation = async () => {
    const targetEmail = (registeredEmail || email).trim();
    if (!targetEmail || resending || submitLockRef.current || cooldownSeconds > 0) return;
    setError(null);
    setResendSuccess(null);
    submitLockRef.current = true;
    setResending(true);
    try {
      const res = await resendSignupConfirmation(targetEmail);
      setResendSuccess(res.message);
      setCooldownSeconds(res.cooldownSeconds);
    } catch (err) {
      if (err instanceof AuthRateLimitError) {
        setCooldownSeconds(err.retryAfterSeconds);
      }
      setError(err instanceof Error ? err.message : 'Unable to resend verification email.');
    } finally {
      submitLockRef.current = false;
      setResending(false);
    }
  };

  const rateLimitedLockout = cooldownSeconds > 0 && !verificationSuccess;

  return (
    <AuthShell
      badge="Create Learner Account"
      title="Create Your Account"
      subtitle="Register with Google or email and password to study English vocabulary and sentence structures."
      onNavigate={onNavigate}
    >
      {!configured ? (
        <SupabaseUnavailableNotice configError={configError} />
      ) : verificationSuccess ? (
        <div className="space-y-4">
          <div
            role="status"
            className="rounded-xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-900/60 p-4 text-sm text-emerald-800 dark:text-emerald-200 space-y-2"
          >
            <div className="flex items-center gap-2 font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Verification Email Sent</span>
            </div>
            <p className="text-xs sm:text-sm leading-relaxed">{verificationSuccess}</p>
            {registeredEmail && (
              <p className="text-xs text-emerald-700/90 dark:text-emerald-300/90">
                Sent to: <span className="font-semibold">{registeredEmail}</span>
              </p>
            )}
          </div>

          {resendSuccess && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/60 p-3 text-xs sm:text-sm text-blue-800 dark:text-blue-200"
            >
              <Mail className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{resendSuccess}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 p-3 text-xs sm:text-sm text-rose-700 dark:text-rose-300"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="button"
            disabled={resending || cooldownSeconds > 0}
            onClick={() => void handleResendConfirmation()}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl text-sm font-semibold border border-stone-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-stone-100 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors"
          >
            <Mail className="w-4 h-4" />
            <span>
              {resending
                ? 'Resending Verification Email...'
                : cooldownSeconds > 0
                  ? `Resend Confirmation Email (${cooldownSeconds}s)`
                  : 'Resend Confirmation Email'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('login')}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 transition-colors"
          >
            <LogIn className="w-4 h-4" />
            <span>Go to Login Page</span>
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 p-3 text-xs sm:text-sm text-rose-700 dark:text-rose-300"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {googleNotice && !error && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 p-3 text-xs sm:text-sm text-amber-800 dark:text-amber-200"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{googleNotice}</span>
            </div>
          )}

          <GoogleSignInButton
            loading={googleSubmitting}
            disabled={submitting || googleSubmitting}
            onClick={() => void handleGoogleRegister()}
          />

          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            {rateLimitedLockout && (
              <div
                role="status"
                className="flex items-center gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 p-3 text-xs sm:text-sm text-amber-800 dark:text-amber-200"
              >
                <Clock className="w-4 h-4 shrink-0" />
                <span>
                  Signup cooldown active: please wait{' '}
                  <span className="font-semibold tabular-nums">{cooldownSeconds}s</span> before
                  trying again.
                </span>
              </div>
            )}

          <div>
            <label
              htmlFor="register-email"
              className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
            >
              Email Address
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="register-email"
                type="email"
                required
                disabled={submitting}
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full pl-10 pr-3.5 py-2.5 min-h-[44px] rounded-xl bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700 disabled:opacity-60"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="register-password"
              className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
            >
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="register-password"
                type={showPassword ? 'text' : 'password'}
                required
                disabled={submitting}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 8 chars with letter & number"
                className="w-full pl-10 pr-11 py-2.5 min-h-[44px] rounded-xl bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700 disabled:opacity-60"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="register-confirm-password"
              className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
            >
              Confirm Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="register-confirm-password"
                type={showPassword ? 'text' : 'password'}
                required
                disabled={submitting}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter your password"
                className="w-full pl-10 pr-3.5 py-2.5 min-h-[44px] rounded-xl bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700 disabled:opacity-60"
              />
            </div>
          </div>

          <div className="rounded-xl bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200/80 dark:border-slate-800 p-3 grid grid-cols-2 gap-1.5 text-[11px]">
            <span
              className={
                passwordRules.minLen
                  ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                  : 'text-slate-500 dark:text-slate-400'
              }
            >
              {passwordRules.minLen ? '✓' : '•'} 8+ characters
            </span>
            <span
              className={
                passwordRules.hasLetter
                  ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                  : 'text-slate-500 dark:text-slate-400'
              }
            >
              {passwordRules.hasLetter ? '✓' : '•'} At least 1 letter
            </span>
            <span
              className={
                passwordRules.hasDigit
                  ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                  : 'text-slate-500 dark:text-slate-400'
              }
            >
              {passwordRules.hasDigit ? '✓' : '•'} At least 1 number
            </span>
            <span
              className={
                passwordRules.matches
                  ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                  : 'text-slate-500 dark:text-slate-400'
              }
            >
              {passwordRules.matches ? '✓' : '•'} Passwords match
            </span>
          </div>

          <button
            type="submit"
            disabled={submitting || googleSubmitting || rateLimitedLockout}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-60 transition-colors"
          >
            <UserPlus className="w-4 h-4" />
            <span>
              {submitting
                ? 'Creating Account...'
                : rateLimitedLockout
                  ? `Please Wait (${cooldownSeconds}s)`
                  : 'Create Account'}
            </span>
          </button>
        </form>
        </div>
      )}

      <div className="pt-4 border-t border-stone-200/80 dark:border-slate-800 text-center">
        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
          Already have an account?{' '}
          <button
            type="button"
            onClick={() => onNavigate('login')}
            className="font-semibold text-blue-700 dark:text-blue-400 hover:underline py-1"
          >
            Sign In
          </button>
        </p>
      </div>
    </AuthShell>
  );
};

// ---------------------------------------------------------------------------
// 3. Forgot Password View (Anti-Enumeration)
// ---------------------------------------------------------------------------
interface ForgotPasswordViewProps {
  configured: boolean;
  configError?: string | null;
  onNavigate: (page: AppPage) => void;
}

export const ForgotPasswordView: React.FC<ForgotPasswordViewProps> = ({
  configured,
  configError,
  onNavigate,
}) => {
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const submitLockRef = useRef(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || submitLockRef.current) return;
    setError(null);
    setSuccessMessage(null);

    const emailErr = validateEmailFormat(email);
    if (emailErr) {
      setError(emailErr);
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const msg = await requestPasswordReset(email);
      setSuccessMessage(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process password reset request.');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      badge="Account Recovery"
      title="Forgot Password?"
      subtitle="Enter your email address and we will send you a secure link to reset your password."
      onNavigate={onNavigate}
    >
      {!configured ? (
        <SupabaseUnavailableNotice configError={configError} />
      ) : successMessage ? (
        <div className="space-y-4">
          <div
            role="status"
            className="rounded-xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-900/60 p-4 text-xs sm:text-sm text-emerald-800 dark:text-emerald-200 space-y-2"
          >
            <div className="flex items-center gap-2 font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Check Your Inbox</span>
            </div>
            <p className="leading-relaxed">{successMessage}</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('login')}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Login</span>
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 p-3 text-xs sm:text-sm text-rose-700 dark:text-rose-300"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label
              htmlFor="forgot-email"
              className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
            >
              Registered Email Address
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="forgot-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full pl-10 pr-3.5 py-2.5 min-h-[44px] rounded-xl bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-60 transition-colors"
          >
            <Mail className="w-4 h-4" />
            <span>{submitting ? 'Sending Reset Link...' : 'Send Reset Link'}</span>
          </button>
        </form>
      )}

      <div className="pt-4 border-t border-stone-200/80 dark:border-slate-800 text-center">
        <button
          type="button"
          onClick={() => onNavigate('login')}
          className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-blue-700 dark:text-blue-400 hover:underline min-h-[40px]"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Return to Login</span>
        </button>
      </div>
    </AuthShell>
  );
};

// ---------------------------------------------------------------------------
// 4. Password Reset View (after clicking Supabase recovery email link)
// ---------------------------------------------------------------------------
interface ResetPasswordViewProps {
  configured: boolean;
  configError?: string | null;
  hasRecoverySession: boolean;
  onNavigate: (page: AppPage) => void;
  onPasswordUpdated: () => Promise<void> | void;
}

export const ResetPasswordView: React.FC<ResetPasswordViewProps> = ({
  configured,
  configError,
  hasRecoverySession,
  onNavigate,
  onPasswordUpdated,
}) => {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [completed, setCompleted] = useState(false);
  const submitLockRef = useRef(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || submitLockRef.current) return;
    setError(null);

    const pwErr = validatePasswordStrength(newPassword);
    if (pwErr) {
      setError(pwErr);
      return;
    }
    const confirmErr = validatePasswordConfirmation(newPassword, confirmPassword);
    if (confirmErr) {
      setError(confirmErr);
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      await completePasswordReset(newPassword, confirmPassword);
      setNewPassword('');
      setConfirmPassword('');
      setCompleted(true);
      await onPasswordUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset password.');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      badge="Set New Password"
      title="Reset Your Password"
      subtitle="Choose a strong new password for your Saiful’s Vocab account."
      onNavigate={onNavigate}
    >
      {!configured ? (
        <SupabaseUnavailableNotice configError={configError} />
      ) : completed ? (
        <div className="space-y-4">
          <div
            role="status"
            className="rounded-xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-900/60 p-4 text-xs sm:text-sm text-emerald-800 dark:text-emerald-200 space-y-2"
          >
            <div className="flex items-center gap-2 font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Password Updated</span>
            </div>
            <p className="leading-relaxed">
              Your password has been updated successfully. You can now sign in with your new
              password.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('login')}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 transition-colors"
          >
            <LogIn className="w-4 h-4" />
            <span>Sign In Now</span>
          </button>
        </div>
      ) : !hasRecoverySession ? (
        <div className="space-y-4">
          <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 p-4 text-xs sm:text-sm text-amber-800 dark:text-amber-300 space-y-1.5">
            <div className="flex items-center gap-2 font-semibold">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>Recovery Session Required</span>
            </div>
            <p className="leading-relaxed">
              Open this page using the password reset link sent to your email, or request a fresh
              reset link below.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('forgot-password')}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 transition-colors"
          >
            <Mail className="w-4 h-4" />
            <span>Request New Reset Link</span>
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 p-3 text-xs sm:text-sm text-rose-700 dark:text-rose-300"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label
              htmlFor="reset-new-password"
              className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
            >
              New Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="reset-new-password"
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="At least 8 chars with letter & number"
                className="w-full pl-10 pr-11 py-2.5 min-h-[44px] rounded-xl bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="reset-confirm-password"
              className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
            >
              Confirm New Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="reset-confirm-password"
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter your new password"
                className="w-full pl-10 pr-3.5 py-2.5 min-h-[44px] rounded-xl bg-[#F7F7F4] dark:bg-[#0B1120] border border-stone-200 dark:border-slate-800 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-60 transition-colors"
          >
            <KeyRound className="w-4 h-4" />
            <span>{submitting ? 'Updating Password...' : 'Save New Password'}</span>
          </button>
        </form>
      )}
    </AuthShell>
  );
};

// ---------------------------------------------------------------------------
// 5. Email Confirmation / Auth Callback Processing View
// ---------------------------------------------------------------------------
interface AuthCallbackViewProps {
  errorMessage?: string | null;
  popupCompleted?: boolean;
  onContinueFromPopup?: () => void;
  onNavigate: (page: AppPage) => void;
}

export const AuthCallbackView: React.FC<AuthCallbackViewProps> = ({
  errorMessage,
  popupCompleted = false,
  onContinueFromPopup,
  onNavigate,
}) => (
  <AuthShell
    badge="Authentication"
    title={
      errorMessage
        ? 'Sign-In Failed'
        : popupCompleted
          ? 'Signed In Successfully'
          : 'Completing Sign-In'
    }
    subtitle={
      errorMessage
        ? 'We could not complete automatic authentication from this link.'
        : popupCompleted
          ? 'Your Google account is signed in. You may close this window or continue here.'
          : 'Confirming your account and preparing your learning workspace...'
    }
    onNavigate={onNavigate}
  >
    {errorMessage ? (
      <div className="space-y-4">
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 p-3 text-xs sm:text-sm text-rose-700 dark:text-rose-300"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMessage}</span>
        </div>
        <div className="flex flex-col sm:flex-row gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('login')}
            className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 transition-colors"
          >
            <LogIn className="w-4 h-4" />
            <span>Go to Login</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('register')}
            className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl text-sm font-medium border border-stone-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-stone-100 dark:hover:bg-slate-800 transition-colors"
          >
            <UserPlus className="w-4 h-4" />
            <span>Register Again</span>
          </button>
        </div>
      </div>
    ) : popupCompleted ? (
      <div className="py-4 space-y-4 text-center">
        <div
          role="status"
          className="flex items-start gap-2 text-left rounded-xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-900/60 p-3.5 text-xs sm:text-sm text-emerald-800 dark:text-emerald-200"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            Authentication finished! You can safely close this popup window or continue directly
            into Saiful&apos;s Vocab below.
          </span>
        </div>
        <button
          type="button"
          onClick={() => (onContinueFromPopup ? onContinueFromPopup() : onNavigate('dashboard'))}
          className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl text-sm font-semibold bg-blue-700 text-white hover:bg-blue-800 transition-colors"
        >
          <LogIn className="w-4 h-4" />
          <span>Continue to Learning Dashboard</span>
        </button>
      </div>
    ) : (
      <div className="py-6 text-center space-y-4">
        <RefreshCw className="w-8 h-8 text-blue-700 dark:text-blue-400 animate-spin mx-auto" />
        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
          Please wait a moment while we sign you in securely...
        </p>
        <button
          type="button"
          onClick={() => onNavigate('login')}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline min-h-[36px]"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Return to Login</span>
        </button>
      </div>
    )}
  </AuthShell>
);
