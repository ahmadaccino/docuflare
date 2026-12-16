import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { AuthStatus, AuthUser } from '@shared/types';
import { api } from './api';

interface AuthContextValue {
  loading: boolean;
  needsSetup: boolean;
  user: AuthUser | null;
  refresh: () => Promise<void>;
  setUser: (user: AuthUser | null) => void;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [user, setUserState] = useState<AuthUser | null>(null);

  const load = useCallback(async () => {
    try {
      const status = await api<AuthStatus>('/api/auth/status');
      setNeedsSetup(status.needsSetup);
      setUserState(status.user);
    } catch {
      setUserState(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const setUser = useCallback((next: AuthUser | null) => {
    setUserState(next);
    if (next) setNeedsSetup(false);
  }, []);

  const signOut = useCallback(async () => {
    await api('/api/auth/logout', { method: 'POST' });
    setUserState(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ loading, needsSetup, user, refresh: load, setUser, signOut }),
    [loading, needsSetup, user, load, setUser, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
