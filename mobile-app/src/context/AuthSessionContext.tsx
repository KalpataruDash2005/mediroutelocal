import React, { createContext, useContext, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getDriver, type DriverProfile } from '@/services/localStore';

const AUTH_ACTIVE_KEY = 'mediroute.standalone.loggedIn';
const AUTH_EXPIRES_KEY = 'mediroute.standalone.sessionExpiresAt';
export const SESSION_TTL_MS = 90 * 86400_000; // 90 days

interface AuthSessionValue {
  ready: boolean;
  loggedIn: boolean;
  hasRegisteredDevice: boolean;
  driver: DriverProfile | null;
  activateSession: (driver: DriverProfile) => Promise<void>;
  signOutSession: () => Promise<void>;
}

const AuthSessionContext = createContext<AuthSessionValue>({
  ready: false,
  loggedIn: false,
  hasRegisteredDevice: false,
  driver: null,
  activateSession: async () => {},
  signOutSession: async () => {},
});

export function AuthSessionProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [loggedIn, setLoggedIn] = useState(false);
  const [driver, setDriver] = useState<DriverProfile | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const [storedDriver, active, expiresRaw] = await Promise.all([
          getDriver(),
          AsyncStorage.getItem(AUTH_ACTIVE_KEY),
          AsyncStorage.getItem(AUTH_EXPIRES_KEY),
        ]);

        setDriver(storedDriver);

        if (storedDriver && active === '1') {
          const expiresAt = expiresRaw ? Number(expiresRaw) : 0;
          if (!expiresRaw || (Number.isFinite(expiresAt) && Date.now() < expiresAt)) {
            if (!expiresRaw) {
              await AsyncStorage.setItem(
                AUTH_EXPIRES_KEY,
                String(Date.now() + SESSION_TTL_MS),
              );
            }
            setLoggedIn(true);
          } else {
            await Promise.all([
              AsyncStorage.removeItem(AUTH_ACTIVE_KEY),
              AsyncStorage.removeItem(AUTH_EXPIRES_KEY),
            ]);
            setLoggedIn(false);
          }
        } else {
          setLoggedIn(false);
        }
      } finally {
        setReady(true);
      }
    })();
  }, []);

  const activateSession = async (nextDriver: DriverProfile) => {
    await Promise.all([
      AsyncStorage.setItem(AUTH_ACTIVE_KEY, '1'),
      AsyncStorage.setItem(AUTH_EXPIRES_KEY, String(Date.now() + SESSION_TTL_MS)),
    ]);
    setDriver(nextDriver);
    setLoggedIn(true);
  };

  const signOutSession = async () => {
    await Promise.all([
      AsyncStorage.removeItem(AUTH_ACTIVE_KEY),
      AsyncStorage.removeItem(AUTH_EXPIRES_KEY),
    ]);
    setLoggedIn(false);
  };

  return (
    <AuthSessionContext.Provider
      value={{
        ready,
        loggedIn,
        hasRegisteredDevice: Boolean(driver),
        driver,
        activateSession,
        signOutSession,
      }}
    >
      {children}
    </AuthSessionContext.Provider>
  );
}

export function useAuthSession() {
  return useContext(AuthSessionContext);
}
