import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { AuthError, Session, User } from '@supabase/supabase-js';
import {
  identifyUser,
  resetAnalyticsUser,
  trackEvent,
} from '../lib/posthog';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

interface AuthActionResult {
  error: AuthError | Error | null;
  needsEmailConfirmation?: boolean;
}

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  loading: boolean;
  isConfigured: boolean;
  signIn: (email: string, password: string) => Promise<AuthActionResult>;
  signUp: (email: string, password: string) => Promise<AuthActionResult>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState<boolean>(isSupabaseConfigured);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }

    let isMounted = true;

    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!isMounted) return;
        setSession(data.session ?? null);
        if (data.session?.user) {
          identifyUser(data.session.user.id, data.session.user.email);
        }
        setLoading(false);
      })
      .catch(() => {
        if (isMounted) setLoading(false);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!isMounted) return;
      setSession(nextSession ?? null);
      if (nextSession?.user) {
        identifyUser(nextSession.user.id, nextSession.user.email);
      } else if (event === 'SIGNED_OUT') {
        resetAnalyticsUser();
      }
      setLoading(false);
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const signIn = async (
    email: string,
    password: string,
  ): Promise<AuthActionResult> => {
    if (!supabase) {
      return {
        error: new Error(
          'Supabase environment variables (VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY) are not configured.',
        ),
      };
    }

    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      trackEvent('auth_login_failed', { reason: error.message });
      return { error };
    }

    if (data.user) {
      identifyUser(data.user.id, data.user.email);
      trackEvent('auth_login_succeeded');
    }

    return { error: null };
  };

  const signUp = async (
    email: string,
    password: string,
  ): Promise<AuthActionResult> => {
    if (!supabase) {
      return {
        error: new Error(
          'Supabase environment variables (VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY) are not configured.',
        ),
      };
    }

    const { data, error } = await supabase.auth.signUp({
      email,
      password,
    });

    if (error) {
      trackEvent('auth_signup_failed', { reason: error.message });
      return { error };
    }

    const needsEmailConfirmation = !data.session;
    if (data.user) {
      identifyUser(data.user.id, data.user.email);
      trackEvent('auth_signup_succeeded', {
        email_confirmation_required: needsEmailConfirmation,
      });
    }

    return { error: null, needsEmailConfirmation };
  };

  const signOut = async (): Promise<void> => {
    if (!supabase) return;
    trackEvent('auth_logout');
    await supabase.auth.signOut();
    resetAnalyticsUser();
  };

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user: session?.user ?? null,
      loading,
      isConfigured: isSupabaseConfigured,
      signIn,
      signUp,
      signOut,
    }),
    [session, loading],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider.');
  }
  return ctx;
}
