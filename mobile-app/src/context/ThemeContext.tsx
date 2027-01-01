import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

export const THEME_PREFS = ['auto', 'light', 'dark'] as const;
export type ThemePref = (typeof THEME_PREFS)[number];
export type ResolvedTheme = 'light' | 'dark';

const THEME_PREF_KEY = 'mediroute.captain.themePref';

export interface ThemeColors {
  bgApp: string;
  surface: string;
  surfaceMuted: string;
  border: string;
  ink: string;
  inkSecondary: string;
  inkMuted: string;
  primary: string;
  primaryFg: string;
  danger: string;
  dangerSoft: string;
  dangerBorder: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  warningBorder: string;
}

export const LIGHT_COLORS: ThemeColors = {
  bgApp: '#f6f7f9',
  surface: '#ffffff',
  surfaceMuted: '#f6f7f9',
  border: '#e4e6eb',
  ink: '#0a0b0d',
  inkSecondary: '#374151',
  inkMuted: '#5a6170',
  primary: '#0a0b0d',
  primaryFg: '#ffffff',
  danger: '#dc2626',
  dangerSoft: '#fef2f2',
  dangerBorder: '#fecaca',
  success: '#16a34a',
  successSoft: '#ecfdf5',
  warning: '#d97706',
  warningSoft: '#fef3c7',
  warningBorder: '#fcd34d',
};

export const DARK_COLORS: ThemeColors = {
  bgApp: '#09090b',
  surface: '#111214',
  surfaceMuted: '#181a20',
  border: '#27272a',
  ink: '#ffffff',
  inkSecondary: '#d4d4d8',
  inkMuted: '#a1a1aa',
  primary: '#ffffff',
  primaryFg: '#0a0b0d',
  danger: '#ef4444',
  dangerSoft: 'rgba(239, 68, 68, 0.16)',
  dangerBorder: 'rgba(239, 68, 68, 0.4)',
  success: '#22c55e',
  successSoft: 'rgba(34, 197, 94, 0.16)',
  warning: '#f59e0b',
  warningSoft: 'rgba(245, 158, 11, 0.16)',
  warningBorder: 'rgba(245, 158, 11, 0.4)',
};

/**
 * Resolves the active theme from a preference.
 * In `'auto'` mode: dark from 19:00 to 05:59, light from 06:00 to 18:59.
 */
export function resolveTheme(pref: ThemePref, date: Date = new Date()): ResolvedTheme {
  if (pref === 'dark') return 'dark';
  if (pref === 'light') return 'light';
  const hour = date.getHours();
  return hour >= 19 || hour < 6 ? 'dark' : 'light';
}

interface ThemeContextValue {
  pref: ThemePref;
  resolved: ResolvedTheme;
  isDark: boolean;
  colors: ThemeColors;
  setPref: (next: ThemePref) => void;
  cyclePref: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  pref: 'auto',
  resolved: resolveTheme('auto'),
  isDark: resolveTheme('auto') === 'dark',
  colors: resolveTheme('auto') === 'dark' ? DARK_COLORS : LIGHT_COLORS,
  setPref: () => {},
  cyclePref: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [pref, setPrefState] = useState<ThemePref>('auto');
  const [resolved, setResolved] = useState<ResolvedTheme>(() => resolveTheme('auto'));

  useEffect(() => {
    let mounted = true;
    AsyncStorage.getItem(THEME_PREF_KEY)
      .then((stored) => {
        if (!mounted) return;
        if (stored === 'auto' || stored === 'light' || stored === 'dark') {
          setPrefState(stored);
          setResolved(resolveTheme(stored));
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    setResolved(resolveTheme(pref));
    if (pref !== 'auto') return;
    const timer = setInterval(() => {
      setResolved(resolveTheme('auto'));
    }, 60_000);
    return () => clearInterval(timer);
  }, [pref]);

  const setPref = useCallback((next: ThemePref) => {
    setPrefState(next);
    setResolved(resolveTheme(next));
    AsyncStorage.setItem(THEME_PREF_KEY, next).catch(() => {});
  }, []);

  const cyclePref = useCallback(() => {
    const idx = THEME_PREFS.indexOf(pref);
    const next = THEME_PREFS[(idx + 1) % THEME_PREFS.length];
    setPref(next);
  }, [pref, setPref]);

  const value = useMemo<ThemeContextValue>(() => {
    const isDark = resolved === 'dark';
    return {
      pref,
      resolved,
      isDark,
      colors: isDark ? DARK_COLORS : LIGHT_COLORS,
      setPref,
      cyclePref,
    };
  }, [pref, resolved, setPref, cyclePref]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
