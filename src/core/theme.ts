export const THEME_NAMES = ['neutral', 'oled', 'ocean'] as const;
export type ThemeName = (typeof THEME_NAMES)[number];
export type ThemeMode = 'light' | 'dark' | 'auto';
export type ResolvedMode = 'light' | 'dark';
export type ThemePreference = { theme: ThemeName; mode: ThemeMode };

export const DEFAULT_THEME: ThemePreference = { theme: 'neutral', mode: 'auto' };

const normalizePreference = (value: unknown): ThemePreference => {
  if (!value || typeof value !== 'object') return { ...DEFAULT_THEME };
  const raw = value as Record<string, unknown>;
  const theme = THEME_NAMES.includes(raw.theme as ThemeName) ? raw.theme as ThemeName : DEFAULT_THEME.theme;
  const mode: ThemeMode = raw.mode === 'light' || raw.mode === 'dark' ? raw.mode : 'auto';
  return { theme, mode };
};

/**
 * Normalize a stored/unknown value into a complete preference.
 * Accepts the legacy `'light' | 'dark' | 'auto'` string (mapped onto the neutral
 * theme), a JSON string of the full preference, or the preference object itself.
 */
export const normalizeTheme = (value: unknown): ThemePreference => {
  if (value == null) return { ...DEFAULT_THEME };
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === 'light' || trimmed === 'dark' || trimmed === 'auto') return { theme: 'neutral', mode: trimmed };
    try { return normalizePreference(JSON.parse(trimmed)); } catch { return { ...DEFAULT_THEME }; }
  }
  return normalizePreference(value);
};

export const serializeTheme = (preference: ThemePreference): string => JSON.stringify(normalizeTheme(preference));

export const resolveTheme = (preference: ThemePreference, systemDark: boolean): ResolvedMode => {
  if (preference.mode === 'auto') return systemDark ? 'dark' : 'light';
  return preference.mode;
};
