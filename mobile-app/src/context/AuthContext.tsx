import React, { createContext, useContext, useEffect, useState } from 'react';
import { api, configureApi } from '@/api/client';
import type { AuthUser, UserRole, VehicleType } from '@/types/mediroute';
import {
  clearSession,
  DEFAULT_API_URL,
  getApiUrl,
  loadSession,
  saveSession,
  setApiUrl as persistApiUrl,
} from '@/utils/storage';

interface AuthContextValue {
  user: AuthUser | null;
  token: string | null;
  apiUrl: string;
  loading: boolean;
  isAdmin: boolean;
  signIn: (email: string, password: string, role?: UserRole) => Promise<void>;
  register: (payload: {
    fullName: string;
    email: string;
    password: string;
    vehicleCallSign: string;
    vehicleType: VehicleType;
  }) => Promise<void>;
  signOut: () => Promise<void>;
  updateApiUrl: (url: string) => Promise<string>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [apiUrl, setApiUrlState] = useState<string>(DEFAULT_API_URL);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const [storedUrl, session] = await Promise.all([getApiUrl(), loadSession()]);
        setApiUrlState(storedUrl);
        configureApi({ baseUrl: storedUrl, token: session.token });
        if (session.token && session.user) {
          setToken(session.token);
          setUser(session.user);
        }
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const signIn = async (email: string, password: string, role: UserRole = 'DRIVER') => {
    const session = await api.login({ email: email.trim(), password, role });
    configureApi({ token: session.accessToken });
    await saveSession(session.accessToken, session.user);
    setToken(session.accessToken);
    setUser(session.user);
  };

  const register = async (payload: {
    fullName: string;
    email: string;
    password: string;
    vehicleCallSign: string;
    vehicleType: VehicleType;
  }) => {
    const session = await api.register({
      ...payload,
      role: 'DRIVER',
    });
    configureApi({ token: session.accessToken });
    await saveSession(session.accessToken, session.user);
    setToken(session.accessToken);
    setUser(session.user);
  };

  const signOut = async () => {
    await api.logout();
    configureApi({ token: null });
    await clearSession();
    setToken(null);
    setUser(null);
  };

  const updateApiUrl = async (url: string) => {
    const saved = await persistApiUrl(url);
    configureApi({ baseUrl: saved });
    setApiUrlState(saved);
    return saved;
  };

  const isAdmin =
    user?.role === 'SUPER_ADMIN' || user?.role === 'ORGANIZATION_ADMIN';

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        apiUrl,
        loading,
        isAdmin,
        signIn,
        register,
        signOut,
        updateApiUrl,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
