import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase, supabaseConfigured } from "../lib/supabase";
import { trackActivity } from "../utils/activity";

interface AuthContextValue {
  configured: boolean;
  loading: boolean;
  session: Session | null;
  user: User | null;
  passwordRecovery: boolean;
  clearPasswordRecovery: () => void;
  signUp: (email: string, password: string, displayName: string) => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  resendVerification: (email: string) => Promise<void>;
  updatePassword: (password: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function authRedirectUrl() {
  return import.meta.env.VITE_AUTH_REDIRECT_URL?.trim() || window.location.origin;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [passwordRecovery, setPasswordRecovery] = useState(false);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }

    let mounted = true;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession);
      if (event === "PASSWORD_RECOVERY") setPasswordRecovery(true);
      if (event === "SIGNED_OUT") setPasswordRecovery(false);
      setLoading(false);
    });

    void supabase.auth.getSession().then(({ data, error }) => {
      if (!mounted) return;
      if (!error) setSession(data.session);
      setLoading(false);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const value = useMemo<AuthContextValue>(() => {
    const client = supabase;
    const unavailable = () => { throw new Error("Authentication is not configured yet."); };
    return {
      configured: supabaseConfigured,
      loading,
      session,
      user: session?.user || null,
      passwordRecovery,
      clearPasswordRecovery: () => setPasswordRecovery(false),
      signUp: async (email, password, displayName) => {
        if (!client) return unavailable();
        const { error } = await client.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: authRedirectUrl(),
            data: { full_name: displayName.trim() },
          },
        });
        if (error) throw error;
      },
      signIn: async (email, password) => {
        if (!client) return unavailable();
        const { error } = await client.auth.signInWithPassword({ email, password });
        if (error) throw error;
      },
      signInWithGoogle: async () => {
        if (!client) return unavailable();
        const { error } = await client.auth.signInWithOAuth({
          provider: "google",
          options: { redirectTo: authRedirectUrl() },
        });
        if (error) throw error;
      },
      sendPasswordReset: async (email) => {
        if (!client) return unavailable();
        const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: authRedirectUrl() });
        if (error) throw error;
      },
      resendVerification: async (email) => {
        if (!client) return unavailable();
        const { error } = await client.auth.resend({
          type: "signup",
          email,
          options: { emailRedirectTo: authRedirectUrl() },
        });
        if (error) throw error;
      },
      updatePassword: async (password) => {
        if (!client) return unavailable();
        const { error } = await client.auth.updateUser({ password });
        if (error) throw error;
        void trackActivity("password_updated");
        setPasswordRecovery(false);
      },
      signOut: async () => {
        if (!client) return unavailable();
        const { data } = await client.auth.getSession();
        if (data.session?.access_token) await trackActivity("logout", data.session.access_token);
        const { error } = await client.auth.signOut({ scope: "local" });
        if (error) throw error;
      },
    };
  }, [loading, session, passwordRecovery]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider.");
  return value;
}
