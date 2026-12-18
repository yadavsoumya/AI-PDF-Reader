import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { BrandMark } from '../components/common/BrandMark';
import { useAuth } from '../context/AuthContext';

type AuthMode = 'login' | 'signup';

interface AuthPageProps {
  initialMode?: AuthMode;
}

export function AuthPage({ initialMode = 'login' }: AuthPageProps) {
  const { user, loading, isConfigured, signIn, signUp } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const emailRef = useRef<HTMLInputElement>(null);

  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const redirectTarget =
    (location.state as { from?: { pathname?: string } } | null)?.from?.pathname ||
    '/dashboard';

  useEffect(() => {
    if (!loading && user) {
      navigate(redirectTarget, { replace: true });
    }
  }, [loading, user, navigate, redirectTarget]);

  const handleModeSwitch = (nextMode: AuthMode) => {
    setMode(nextMode);
    setErrorMessage(null);
    setStatusMessage(null);
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMessage('Please enter both your email address and password.');
      emailRef.current?.focus();
      return;
    }

    if (mode === 'signup' && password.length < 8) {
      setErrorMessage('Password must be at least 8 characters long.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'login') {
        const { error } = await signIn(trimmedEmail, password);
        if (error) {
          setErrorMessage(error.message);
          return;
        }
        navigate(redirectTarget, { replace: true });
      } else {
        const { error, needsEmailConfirmation } = await signUp(
          trimmedEmail,
          password,
        );
        if (error) {
          setErrorMessage(error.message);
          return;
        }
        if (needsEmailConfirmation) {
          setStatusMessage(
            `Account created for ${trimmedEmail}. Please check your inbox to confirm your email before signing in.`,
          );
          setMode('login');
        } else {
          navigate(redirectTarget, { replace: true });
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface font-body antialiased">
      <header className="border-b border-border-subtle bg-surface/85 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-gutter-md sm:px-gutter-lg lg:px-gutter-xl h-16 flex items-center justify-between">
          <Link
            to="/"
            className="inline-flex items-center gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
          >
            <BrandMark variant="dark" />
            <span className="font-headline text-headline-subsection tracking-tight text-on-surface">
              AI PDF Reader
            </span>
          </Link>

          <Link
            to="/"
            className="text-body-sm text-foreground-muted hover:text-on-surface transition-colors duration-state-change"
          >
            Back to overview
          </Link>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-gutter-md py-section-y">
        <div className="w-full max-w-md bg-surface border border-border-subtle rounded-lg p-gutter-xl card-ambient-shadow space-y-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-border-subtle bg-surface-secondary">
              <span className="w-1.5 h-1.5 rounded-full bg-scanner-laser" />
              <span className="font-label text-label-sm uppercase text-foreground-subtle">
                SUPABASE AUTH • RLS ISOLATED
              </span>
            </div>

            <h1 className="font-headline text-headline-section-mobile sm:text-headline-subsection text-on-surface">
              {mode === 'login' ? 'Sign in to workspace' : 'Create your workspace'}
            </h1>
            <p className="text-body-sm text-foreground-muted">
              {mode === 'login'
                ? 'Access your private PDF library, OCR index, and RAG conversations.'
                : 'Start uploading native or scanned PDFs with isolated pgvector indexing.'}
            </p>
          </div>

          {/* Auth Mode Switcher */}
          <div
            role="tablist"
            aria-label="Authentication mode"
            className="grid grid-cols-2 gap-1 bg-surface-muted p-1 rounded-full"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              onClick={() => handleModeSwitch('login')}
              className={`px-3 py-2 rounded-full font-label text-label-lg transition-colors duration-state-change ${
                mode === 'login'
                  ? 'bg-primary text-on-primary'
                  : 'text-foreground-muted hover:text-on-surface'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signup'}
              onClick={() => handleModeSwitch('signup')}
              className={`px-3 py-2 rounded-full font-label text-label-lg transition-colors duration-state-change ${
                mode === 'signup'
                  ? 'bg-primary text-on-primary'
                  : 'text-foreground-muted hover:text-on-surface'
              }`}
            >
              Create account
            </button>
          </div>

          {!isConfigured && (
            <div
              role="status"
              className="rounded-md border border-border-subtle bg-surface-secondary p-3.5 text-body-sm text-foreground-muted"
            >
              <strong className="text-on-surface block mb-1">
                Supabase environment not configured
              </strong>
              Set <code className="font-mono text-mono-sm">VITE_SUPABASE_URL</code> and{' '}
              <code className="font-mono text-mono-sm">VITE_SUPABASE_ANON_KEY</code> in{' '}
              <code className="font-mono text-mono-sm">frontend/.env</code> to enable live
              authentication.
            </div>
          )}

          {statusMessage && (
            <div
              role="status"
              className="rounded-md border border-border-subtle bg-surface-secondary p-3.5 text-body-sm text-on-surface"
            >
              {statusMessage}
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="rounded-md border border-red-300 bg-red-50 p-3.5 text-body-sm text-red-900"
            >
              {errorMessage}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <label
                htmlFor="auth-email"
                className="block font-label text-label-lg text-on-surface"
              >
                Email address
              </label>
              <input
                ref={emailRef}
                id="auth-email"
                name="email"
                type="email"
                autoComplete="email"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                required
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (errorMessage) setErrorMessage(null);
                }}
                placeholder="researcher@zurich-lab.ch"
                className="w-full min-h-[48px] px-4 py-2.5 rounded-DEFAULT border border-border-subtle bg-surface text-body-md text-on-surface placeholder:text-foreground-subtle focus:outline-none focus:border-primary"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="auth-password"
                  className="block font-label text-label-lg text-on-surface"
                >
                  Password
                </label>
                <button
                  type="button"
                  aria-pressed={showPassword}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="font-mono text-mono-sm text-foreground-muted hover:text-on-surface transition-colors duration-state-change"
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
              {mode === 'signup' && (
                <p
                  id="auth-password-hint"
                  className="text-body-sm text-foreground-subtle"
                >
                  Minimum 8 characters.
                </p>
              )}
              <input
                id="auth-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                aria-describedby={
                  mode === 'signup' ? 'auth-password-hint' : undefined
                }
                minLength={mode === 'signup' ? 8 : undefined}
                required
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (errorMessage) setErrorMessage(null);
                }}
                placeholder="••••••••••••"
                className="w-full min-h-[48px] px-4 py-2.5 rounded-DEFAULT border border-border-subtle bg-surface text-body-md text-on-surface placeholder:text-foreground-subtle focus:outline-none focus:border-primary"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 bg-primary text-on-primary px-6 py-3 rounded-full font-label text-label-lg hover:bg-primary-hover disabled:opacity-60 transition-colors duration-state-change"
            >
              {submitting
                ? mode === 'login'
                  ? 'Signing in...'
                  : 'Creating account...'
                : mode === 'login'
                  ? 'Sign in'
                  : 'Create account'}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
