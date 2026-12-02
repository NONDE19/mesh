import React, { createContext, useCallback, useContext, useState } from 'react';
import { apiRequest, setApiToken } from '../services/api';
import { UserProfile, UserRole } from '../types/coopmesh';

interface AuthContextValue {
  user: UserProfile | null;
  token: string | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  demoLogin: (role: UserRole) => Promise<void>;
  register: (payload: { email: string; password: string; fullName: string; phoneNumber: string }) => Promise<void>;
  logout: () => void;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const applySession = useCallback((nextToken: string, nextUser: UserProfile) => {
    setApiToken(nextToken);
    setToken(nextToken);
    setUser(nextUser);
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      setLoading(true);
      try {
        const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        applySession(res.token, res.user);
      } finally {
        setLoading(false);
      }
    },
    [applySession]
  );

  const demoLogin = useCallback(
    async (role: UserRole) => {
      setLoading(true);
      try {
        const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/demo-login', {
          method: 'POST',
          body: JSON.stringify({ role }),
        });
        applySession(res.token, res.user);
      } finally {
        setLoading(false);
      }
    },
    [applySession]
  );

  const register = useCallback(
    async (payload: { email: string; password: string; fullName: string; phoneNumber: string }) => {
      setLoading(true);
      try {
        const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        applySession(res.token, res.user);
      } finally {
        setLoading(false);
      }
    },
    [applySession]
  );

  const logout = useCallback(() => {
    setApiToken(null);
    setToken(null);
    setUser(null);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!token) return;
    const res = await apiRequest<{ user: UserProfile }>('/api/auth/me');
    setUser(res.user);
  }, [token]);

  return (
    <AuthContext.Provider value={{ user, token, loading, login, demoLogin, register, logout, refreshProfile }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
