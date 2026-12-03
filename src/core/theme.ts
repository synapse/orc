export const LIGHT_THEMES = [
  { id: 'neutral', label: 'Neutral', hint: 'Crisp monochrome' },
  { id: 'oled', label: 'Paper', hint: 'Warm paper' },
  { id: 'ocean', label: 'Ocean', hint: 'Blue-tinted' },
  { id: 'sage', label: 'Sage', hint: 'Soft green' },
  { id: 'rose', label: 'Rose', hint: 'Warm blush' },
  { id: 'sand', label: 'Sand', hint: 'Golden tan' },
  { id: 'lavender', label: 'Lavender', hint: 'Soft violet' },
  { id: 'mint', label: 'Mint', hint: 'Cool mint' },
  { id: 'sky', label: 'Sky', hint: 'Bright blue' },
  { id: 'clay', label: 'Clay', hint: 'Earthy terracotta' },
] as const;

export const DARK_THEMES = [
  { id: 'neutral', label: 'Neutral', hint: 'Balanced charcoal' },
  { id: 'oled', label: 'OLED', hint: 'True black' },
  { id: 'ocean', label: 'Ocean', hint: 'Deep navy' },
  { id: 'forest', label: 'Forest', hint: 'Green-black' },
  { id: 'plum', label: 'Plum', hint: 'Purple-black' },
  { id: 'ember', label: 'Ember', hint: 'Warm brown-black' },
  { id: 'slate', label: 'Slate', hint: 'Cool blue-gray' },
  { id: 'wine', label: 'Wine', hint: 'Deep burgundy' },
  { id: 'teal', label: 'Teal', hint: 'Deep teal' },
  { id: 'rust', label: 'Rust', hint: 'Warm rust' },
] as const;

export type LightThemeName = (typeof LIGHT_THEMES)[number]['id'];
export type DarkThemeName = (typeof DARK_THEMES)[number]['id'];
export type ThemeMode = 'light' | 'dark' | 'auto';
export type ResolvedMode = 'light' | 'dark';
export type ThemePreference = { light: LightThemeName; dark: DarkThemeName; mode: ThemeMode };

export const DEFAULT_THEME: ThemePreference = { light: 'neutral', dark: 'neutral', mode: 'auto' };

const lightIds = new Set<string>(LIGHT_THEMES.map((theme) => theme.id));
const darkIds = new Set<string>(DARK_THEMES.map((theme) => theme.id));
const isLightTheme = (value: unknown): value is LightThemeName => typeof value === 'string' && lightIds.has(value);
const isDarkTheme = (value: unknown): value is DarkThemeName => typeof value === 'string' && darkIds.has(value);
const readMode = (value: unknown): ThemeMode => value === 'light' || value === 'dark' ? value : 'auto';

const normalizePreference = (value: unknown): ThemePreference => {
  if (!value || typeof value !== 'object') return { ...DEFAULT_THEME };
  const raw = value as Record<string, unknown>;
  const mode = readMode(raw.mode);
  const light = isLightTheme(raw.light) ? raw.light : DEFAULT_THEME.light;
  const dark = isDarkTheme(raw.dark) ? raw.dark : DEFAULT_THEME.dark;
  // Stored preferences from before the split have `theme` and no `light`/`dark`.
  if (raw.light !== undefined || raw.dark !== undefined) return { light, dark, mode };
  return {
    light: isLightTheme(raw.theme) ? raw.theme : DEFAULT_THEME.light,
    dark: isDarkTheme(raw.theme) ? raw.theme : DEFAULT_THEME.dark,
    mode,
  };
};

/**
 * Normalize a stored/unknown value into a complete preference.
 * Accepts the legacy `'light' | 'dark' | 'auto'` string, the legacy
 * `{ theme, mode }` object, a JSON string, or the current object.
 */
export const normalizeTheme = (value: unknown): ThemePreference => {
  if (value == null) return { ...DEFAULT_THEME };
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === 'light' || trimmed === 'dark' || trimmed === 'auto') {
      return { ...DEFAULT_THEME, mode: trimmed };
    }
    try { return normalizePreference(JSON.parse(trimmed)); } catch { return { ...DEFAULT_THEME }; }
  }
  return normalizePreference(value);
};

export const serializeTheme = (preference: ThemePreference): string => JSON.stringify(normalizeTheme(preference));

export const resolveTheme = (preference: ThemePreference, systemDark: boolean): ResolvedMode => {
  if (preference.mode === 'auto') return systemDark ? 'dark' : 'light';
  return preference.mode;
};

/** The theme id currently applied to the document for this system appearance. */
export const activeThemeName = (preference: ThemePreference, systemDark: boolean) =>
  resolveTheme(preference, systemDark) === 'dark' ? preference.dark : preference.light;
