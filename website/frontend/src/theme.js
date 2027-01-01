export const THEME_PREFS = ['auto', 'light', 'dark'];

/**
 * Resolves user theme preference ('auto' | 'light' | 'dark') to 'light' or 'dark'.
 * In 'auto' mode, switches to 'dark' at night (19:00–05:59) and 'light' during daytime (06:00–18:59).
 */
export function resolveTheme(pref = 'auto', now = new Date()) {
  if (pref === 'light' || pref === 'dark') return pref;
  const hour = now.getHours();
  return hour >= 19 || hour < 6 ? 'dark' : 'light';
}

export function nextThemePref(current = 'auto') {
  const idx = THEME_PREFS.indexOf(current);
  return THEME_PREFS[(idx + 1) % THEME_PREFS.length];
}
